const assert = require("node:assert/strict");
const { test } = require("node:test");
const { exifJpeg, exifSegment, jpegHeader } = require("./fixtures/exif-jpeg.cjs");
const { finishLoading, loadWithQueuedDuplicate, mountImage, unmountImage } = require("./image-lifecycle.cjs");
const { setImmediate, setTimeout } = require("node:timers/promises");
const { createCanvas, loadImage } = require("@napi-rs/canvas");
const { trackExportCanvases, decodePixels } = require("./export-canvas.cjs");
const { attachPreviews } = require("../dist/cropper-preview");
const { JSDOM } = require("jsdom");
const { installDOMGlobals } = require("./dom-globals.cjs");
const { default: Stream } = require("xstream");

function setupDOM(t, url) {
    const { window } = new JSDOM('<div><img id="cropper-image"></div>', { pretendToBeVisual: true, url });
    installDOMGlobals(t, window, "CustomEvent");
    const { document } = window;
    const { CropperComponent } = require("..");
    return { window, document, CropperComponent };
}

const setup = (t, export$, { initialImage, aspectRatio$, documentUrl, onMount, ...props } = {}) => {
    const { window, document, CropperComponent } = setupDOM(t, documentUrl);
    const element = document.querySelector("#cropper-image");
    const image$ = Stream.never();
    const error = t.mock.fn();
    const sinks = CropperComponent({
        DOM: {},
        image$: initialImage === undefined ? image$ : image$.startWith(initialImage),
        export$,
        aspectRatio$,
        props$: Stream.of({ checkOrientation: false, autoCrop: false, error, ...props })
    });
    let cropper;
    sinks.cropper$.addListener({
        next: value => {
            cropper = value;
            onMount?.(value);
        }
    });
    mountImage(sinks, element);
    return { window, document, element, image$, sinks, currentCropper: () => cropper, error };
};

function assertCropperError(error, element, detail) {
    assert.equal(error.mock.callCount(), 1);
    const [call] = error.mock.calls;
    const [event] = call.arguments;
    assert.equal(call.this, element);
    assert.equal(event.detail, detail);
    assert.equal(event.bubbles, true);
    assert.equal(event.cancelable, true);
}

test("emits the cropper before the initial image has a canvas and reports an empty crop box on ready", t => {
    const { window, document, CropperComponent } = setupDOM(t);
    const element = document.querySelector("#cropper-image");
    const cropBoxes = [];
    const ready = t.mock.fn(event => cropBoxes.push(event.currentTarget.cropper.getCropBoxData()));
    const readyEvent = t.mock.fn();
    element.addEventListener("ready", readyEvent);
    const sinks = CropperComponent({
        DOM: {},
        image$: Stream.of("/initial.png"),
        props$: Stream.of({ autoCrop: false, ready })
    });
    t.after(() => sinks.dispose());
    const canvases = [];
    sinks.cropper$.take(1).addListener({ next: cropper => canvases.push(cropper.getCroppedCanvas()) });

    mountImage(sinks, element);

    assert.deepEqual(canvases, [null]);
    assert.equal(ready.mock.callCount(), 0);

    const cropper = element.cropper;
    finishLoading(cropper, 320, 240);
    assert.equal(ready.mock.callCount(), 1);
    assert.equal(readyEvent.mock.callCount(), 1);
    const event = ready.mock.calls[0].arguments[0];
    assert.equal(event, readyEvent.mock.calls[0].arguments[0]);
    assert.ok(event instanceof window.CustomEvent);
    assert.equal(event.detail, null);
    assert.deepEqual(cropBoxes, [{}]);
});

for (const [suffix, expected] of [
    ["#section?part=1", "?timestamp=123456789#section?part=1"],
    ["?size=large#section", "?size=large&timestamp=123456789#section"]
]) {
    test(`places the cross-origin timestamp before the fragment in photo.jpg${suffix}`, t => {
        const url = "https://images.test/photo.jpg";
        t.mock.method(Date, "now", () => 123456789);
        const { document, element, sinks, currentCropper } = setup(t, undefined, {
            documentUrl: "https://example.test/",
            initialImage: url + suffix
        });
        t.after(() => sinks.dispose());

        finishLoading(currentCropper(), 320, 240);

        assert.equal(element.src, url + suffix);
        assert.equal(document.querySelector(".cropper-canvas img").src, url + expected);
        assert.equal(document.querySelector(".cropper-view-box img").src, url + expected);
    });
}

test("reports a malformed preview selector and cleans up the failed build", t => {
    const ready = t.mock.fn();
    const { window, document, element, sinks, currentCropper, error } = setup(t, undefined, {
        initialImage: "/initial.png",
        preview: "[",
        ready
    });
    t.after(() => sinks.dispose());
    const uncaught = [];
    window.addEventListener("error", event => {
        if (event instanceof window.ErrorEvent) {
            event.preventDefault();
            uncaught.push(event.error);
        }
    });
    const cropper = currentCropper();
    const clone = cropper.image;

    const query = t.mock.method(document, "querySelectorAll");
    finishLoading(cropper, 320, 240);

    const failure = query.mock.calls.find(call => call.arguments[0] === "[").error;
    assert.equal(failure.name, "SyntaxError");
    assertCropperError(error, element, failure);
    assert.equal(ready.mock.callCount(), 0);
    assert.deepEqual(uncaught, []);
    assert.equal(clone.isConnected, false);

    sinks.dispose();
    assert.equal(document.querySelector(".cropper-container"), null);
    assert.deepEqual(Array.from(document.images), [element]);
    assert.equal(element.classList.contains("cropper-hidden"), false);
});

for (const target of ["selector", "element"]) {
    test(`rejects a preview ancestor supplied by ${target} before changing any target`, t => {
        const ready = t.mock.fn();
        const { document, element, sinks, currentCropper, error } = setup(t, undefined, {
            initialImage: "/initial.png",
            ready
        });
        const container = element.parentElement;
        const app = document.createElement("main");
        app.id = "app";
        container.before(app);
        app.append(container);
        const button = document.createElement("button");
        container.prepend(button);
        const preview = document.createElement("div");
        preview.id = "preview";
        preview.textContent = "Original";
        app.before(preview);
        const cropper = currentCropper();
        cropper.options.preview = target === "selector" ? "#preview, #app" : container;

        finishLoading(cropper, 320, 240);

        assert.equal(error.mock.callCount(), 1);
        assert.equal(error.mock.calls[0].this, element);
        assert.match(error.mock.calls[0].arguments[0].detail.message, /contain the cropper source/);
        assert.equal(ready.mock.callCount(), 0);
        assertIntact();

        sinks.dispose();
        assert.equal(element.cropper, undefined);
        assertIntact();

        function assertIntact() {
            assert.equal(preview.textContent, "Original");
            assert.deepEqual(Array.from(app.childNodes), [container]);
            assert.deepEqual(Array.from(container.childNodes), [button, element]);
            assert.equal(document.querySelector("#cropper-image"), element);
            assert.equal(element.classList.contains("cropper-hidden"), false);
            assert.equal(document.querySelector(".cropper-container"), null);
        }
    });
}

for (const target of ["selector", "element", "source ancestor"]) {
    test(`rejects a sibling cropper preview supplied by ${target} without disrupting its controls`, t => {
        const { document, element, sinks, currentCropper } = setup(t, undefined, {
            initialImage: "/first.png",
            autoCrop: true
        });
        const first = currentCropper();
        const image = first.image;
        const container = element.parentElement;
        if (target !== "source ancestor") finishLoading(first, 320, 240);

        const independent = document.createElement("div");
        independent.textContent = "Original";
        const sibling = document.createElement("img");
        const siblingContainer = document.createElement("div");
        siblingContainer.append(sibling);
        document.body.append(independent, siblingContainer);
        const preview = {
            selector: ".cropper-canvas",
            element: first.canvas,
            "source ancestor": [independent, container]
        }[target];
        const error = t.mock.fn();
        const second = require("..").CropperComponent({
            DOM: {},
            image$: Stream.of("/second.png"),
            props$: Stream.of({ checkOrientation: false, preview, error })
        });
        mountImage(second, sibling);
        finishLoading(sibling.cropper, 320, 240);

        assert.equal(error.mock.callCount(), 1);
        assert.equal(error.mock.calls[0].this, sibling);
        assert.equal(
            error.mock.calls[0].arguments[0].detail.message,
            "A preview target cannot overlap another mounted cropper."
        );
        assert.equal(sibling.cropper.ready, false);
        assert.equal(independent.textContent, "Original");
        assert.equal(independent.cropperPreview, undefined);
        if (target === "source ancestor") finishLoading(first, 320, 240);
        assert.equal(first.canvas.firstChild, image);
        assert.equal(image.isConnected, true);
        const { left } = first.getCropBoxData();
        first.setCropBoxData({ left: left - 5 });
        assert.equal(first.getCropBoxData().left, left - 5);

        second.dispose();
        sinks.dispose();
        assert.equal(sibling.cropper, undefined);
        assert.equal(element.cropper, undefined);
        assert.equal(document.querySelector(".cropper-container, .cropper-hidden"), null);
        assert.deepEqual(Array.from(document.images), [element, sibling]);
    });
}

for (const direct of [false, true]) {
    test(`resolves a relative URL once for a full replacement via ${direct ? "replace()" : "image$"}`, async t => {
        const { document, element, image$, currentCropper, sinks } = setup(t, undefined, {
            documentUrl: "https://example.test/editor/",
            initialImage: "first.png"
        });
        t.after(() => sinks.dispose());
        const cropper = currentCropper();
        finishLoading(cropper, 320, 240);
        const createElement = t.mock.method(document, "createElement");

        if (direct) cropper.replace("next.png");
        else image$.shamefullySendNext("next.png");
        await Promise.resolve();

        assert.equal(createElement.mock.calls.filter(call => call.arguments[0] === "a").length, 1);
        assert.equal(element.getAttribute("src"), "next.png");
        assert.equal(cropper.image.getAttribute("src"), "https://example.test/editor/next.png");
    });
}

test("reloads a relative image after navigation and preserves the crop on repeated emissions", async t => {
    const { window, image$, currentCropper, sinks } = setup(t, undefined, {
        documentUrl: "https://example.test/editor/one/",
        checkCrossOrigin: false,
        initialImage: "photo.png"
    });
    t.after(() => sinks.dispose());
    const cropper = currentCropper();
    const first = cropper.image;
    assert.equal(first.src, "https://example.test/editor/one/photo.png");
    finishLoading(cropper, 320, 240);

    window.history.pushState(null, "", "/editor/two/");
    image$.shamefullySendNext("photo.png");
    await Promise.resolve();
    const second = cropper.image;
    assert.notEqual(second, first);
    assert.equal(second.src, "https://example.test/editor/two/photo.png");
    finishLoading(cropper, 320, 240);
    cropper.crop().setCropBoxData({ left: 20, top: 10, width: 100, height: 80 });
    const box = cropper.getCropBoxData();

    image$.shamefullySendNext("photo.png");
    await Promise.resolve();
    assert.equal(cropper.image, second);
    assert.deepEqual(cropper.getCropBoxData(), box);
});

test("restores a streamed image after an imperative replacement and skips duplicates", async t => {
    const { element, image$, currentCropper } = setup(t);
    const cropper = currentCropper();
    const ready = t.mock.fn();
    element.addEventListener("ready", ready);

    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    finishLoading(cropper, 320, 240);
    cropper.replace("second.png");
    finishLoading(cropper, 320, 240);
    assert.equal(cropper.image.getAttribute("src"), "second.png");
    assert.equal(ready.mock.callCount(), 2);

    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    assert.equal(cropper.image.getAttribute("src"), "first.png");
    finishLoading(cropper, 320, 240);
    const restoredImage = cropper.image;
    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    assert.equal(cropper.image, restoredImage);
    assert.equal(cropper.ready, true);
    assert.equal(ready.mock.callCount(), 3);
});

const touchPointer = window => (target, type, pointerId, clientX) =>
    target.dispatchEvent(
        new window.PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId,
            pointerType: "touch",
            clientX,
            clientY: 70
        })
    );

test("disabling cancels the drag and lets a new finger resize without zooming", t => {
    const { window, document, sinks, currentCropper } = setup(t, undefined, {
        initialImage: "first.png",
        autoCrop: true
    });
    t.after(sinks.dispose);
    const cropper = currentCropper();
    const pointer = touchPointer(window);
    const moves = [];
    sinks.cropMove$.addListener({ next: event => moves.push(event.detail.action) });

    finishLoading(cropper, 320, 240);
    cropper.setCropBoxData({ left: 20, top: 10, width: 100, height: 80 });
    pointer(cropper.face, "pointerdown", 1, 50);
    pointer(document, "pointermove", 1, 60);
    cropper.disable();
    pointer(document, "pointerup", 1, 60);
    cropper.enable();

    pointer(document, "pointermove", 2, 110);
    pointer(cropper.cropBox.querySelector(".point-e"), "pointerdown", 2, 130);
    pointer(document, "pointermove", 2, 150);
    pointer(document, "pointerup", 2, 150);

    assert.deepEqual(moves, ["all", "e"]);
    assert.deepEqual(cropper.getCropBoxData(), { left: 30, top: 10, width: 120, height: 80 });
});

[
    { action: "disabling", interrupt: cropper => cropper.disable(), disabled: true },
    {
        action: "disabling and immediately re-enabling",
        interrupt: cropper => cropper.disable().enable(),
        disabled: false
    }
].forEach(({ action, interrupt, disabled }) => {
    test(`${action} from cropMove$ cancels the current move and allows a fresh drag`, t => {
        const { window, document, sinks, currentCropper } = setup(t, undefined, {
            initialImage: "first.png",
            autoCrop: true
        });
        t.after(sinks.dispose);
        const cropper = currentCropper();
        let gesture;
        const pointer = touchPointer(window);
        const uncaught = [];
        window.addEventListener("error", event => uncaught.push(event.error));
        sinks.cropMove$.take(1).addListener({
            next: event => {
                interrupt(cropper);
                gesture = event;
            }
        });

        finishLoading(cropper, 320, 240);
        cropper.setCropBoxData({ left: 20, top: 10, width: 100, height: 80 });
        pointer(cropper.face, "pointerdown", 1, 50);
        pointer(document, "pointermove", 1, 60);
        assert.deepEqual(uncaught, []);
        assert.equal(cropper.disabled, disabled);
        assert.equal(gesture.defaultPrevented, true);

        if (disabled) cropper.enable();
        pointer(document, "pointermove", 1, 80);
        pointer(document, "pointerup", 1, 80);
        assert.equal(cropper.getCropBoxData().left, 20);

        pointer(cropper.face, "pointerdown", 2, 50);
        pointer(document, "pointermove", 2, 70);
        pointer(document, "pointerup", 2, 70);
        assert.equal(cropper.getCropBoxData().left, 40);
        assert.deepEqual(uncaught, []);
    });

    test(`${action} from zoom$ cancels a pinch and allows movement, zoom and PNG export after enabling`, async t => {
        const export$ = Stream.never();
        const { window, sinks, currentCropper } = setup(t, export$, { initialImage: "first.png", autoCrop: true });
        t.after(sinks.dispose);
        const cropper = currentCropper();
        let gesture;
        trackExportCanvases(t, window, cropper.image, () => createCanvas(320, 240));
        finishLoading(cropper, 320, 240);
        const before = cropper.getCanvasData();
        const touch = (type, distance) =>
            new window.TouchEvent(type, {
                cancelable: true,
                changedTouches: [50, 50 + distance].map((pageX, identifier) => ({ identifier, pageX, pageY: 70 }))
            });
        sinks.zoom$.take(1).addListener({
            next: event => {
                interrupt(cropper);
                gesture = event;
            }
        });

        cropper.cropStart(touch("touchstart", 100));
        cropper.cropMove(touch("touchmove", 120));
        assert.equal(cropper.disabled, disabled);
        assert.equal(gesture.defaultPrevented, true);
        assert.deepEqual(cropper.getCanvasData(), before);

        if (disabled) cropper.enable();
        cropper.move(10, 5);
        assert.equal(cropper.getCanvasData().left, before.left + 10);
        assert.equal(cropper.getCanvasData().top, before.top + 5);
        cropper.zoom(0.2);
        assert.ok(cropper.getCanvasData().width > before.width);

        const result = new Promise(next => sinks.exportResult$.take(1).addListener({ next }));
        export$.shamefullySendNext(null);
        const { blob } = await result;
        assert.equal(blob.type, "image/png");
        const png = await loadImage(Buffer.from(await blob.arrayBuffer()));
        assert.ok(png.width > 0 && png.height > 0);
    });
});

test("disabling removes the temporary modal overlay before a crop is drawn", t => {
    const { window, sinks, currentCropper } = setup(t, undefined, { initialImage: "first.png" });
    t.after(sinks.dispose);
    const cropper = currentCropper();
    finishLoading(cropper, 320, 240);
    touchPointer(window)(cropper.dragBox, "pointerdown", 1, 50);
    assert.ok(cropper.dragBox.classList.contains("cropper-modal"));

    cropper.disable();
    assert.ok(!cropper.dragBox.classList.contains("cropper-modal"));
});

[true, false].forEach(modal => {
    test(`disabling at the start of a new crop restores the existing selection with modal=${modal}`, t => {
        const { window, sinks, currentCropper } = setup(t, undefined, {
            initialImage: "first.png",
            autoCrop: true,
            modal
        });
        t.after(sinks.dispose);
        const cropper = currentCropper();
        finishLoading(cropper, 320, 240);
        const selection = cropper.getCropBoxData();
        const hasOverlay = () => cropper.dragBox.classList.contains("cropper-modal");
        assert.equal(hasOverlay(), modal);

        assert.equal(touchPointer(window)(cropper.dragBox, "pointerdown", 1, 5), false);
        assert.ok(hasOverlay());
        cropper.disable();

        assert.equal(hasOverlay(), modal);
        assert.deepEqual(cropper.getCropBoxData(), selection);
    });
});

[
    {
        entryPoint: "image$",
        replace: ({ image$ }) => image$.shamefullySendNext("second.png"),
        target: ".cropper-face",
        action: "all",
        expectedBox: { left: 40, top: 10, width: 100, height: 80 }
    },
    {
        entryPoint: "cropper.replace()",
        replace: ({ cropper }) => cropper.replace("second.png"),
        target: ".point-e",
        action: "e",
        expectedBox: { left: 20, top: 10, width: 120, height: 80 }
    }
].forEach(({ entryPoint, replace, target, action, expectedBox }) => {
    test(`starts a fresh single-finger drag after replacement via ${entryPoint}`, async t => {
        const { window, document, image$, sinks, currentCropper } = setup(t, undefined, {
            initialImage: "first.png",
            autoCrop: true
        });
        t.after(sinks.dispose);
        const cropper = currentCropper();
        const initialBox = { left: 20, top: 10, width: 100, height: 80 };
        const pointer = touchPointer(window);
        const starts = [];
        sinks.cropStart$.addListener({ next: event => starts.push(event.detail.action) });

        finishLoading(cropper, 320, 240);
        cropper.setCropBoxData(initialBox);
        pointer(cropper.face, "pointerdown", 1, 50);
        pointer(document, "pointermove", 1, 60);
        assert.equal(cropper.getCropBoxData().left, 30);

        replace({ cropper, image$ });
        await Promise.resolve();
        assert.equal(cropper.ready, false);
        pointer(document, "pointerup", 1, 60);
        finishLoading(cropper, 320, 240);
        cropper.setCropBoxData(initialBox);
        const moves = [];
        sinks.cropMove$.addListener({ next: event => moves.push(event.detail.action) });
        pointer(document, "pointermove", 2, 110);
        pointer(cropper.cropBox.querySelector(target), "pointerdown", 2, 120);
        pointer(document, "pointermove", 2, 140);
        pointer(document, "pointerup", 2, 140);

        assert.deepEqual(starts, ["all", action]);
        assert.deepEqual(moves, [action]);
        assert.deepEqual(cropper.getCropBoxData(), expectedBox);
    });
});

for (const [name, props, transforms] of [
    ["default transforms", null, { rotate: 0, scaleX: 1, scaleY: 1 }],
    ["only rotation enabled", { rotatable: true, scalable: false }, { rotate: 0 }],
    ["only scaling enabled", { rotatable: false, scalable: true }, { scaleX: 1, scaleY: 1 }],
    ["both transforms disabled", { rotatable: false, scalable: false }, {}]
]) {
    test(`returns crop data with ${name} before and after the first image loads`, async t => {
        const { document, CropperComponent } = setupDOM(t);
        const image$ = Stream.never();
        const sinks = CropperComponent({ DOM: {}, image$, props$: Stream.of(props) });
        t.after(() => sinks.dispose());
        const instances = [];
        sinks.cropper$.addListener({
            next: cropper => {
                assert.deepEqual(cropper.getData(), { x: 0, y: 0, width: 0, height: 0, ...transforms });
                instances.push(cropper);
            }
        });
        mountImage(sinks, document.querySelector("#cropper-image"));
        assert.equal(instances.length, 1);

        const [cropper] = instances;
        image$.shamefullySendNext("first.png");
        await Promise.resolve();
        finishLoading(cropper, 320, 240);
        cropper.setData({ x: 20, y: 30, width: 100, height: 80 });
        assert.deepEqual(cropper.getData(true), { x: 20, y: 30, width: 100, height: 80, ...transforms });
    });
}

test("guards movement and transforms before and during the first image load", async t => {
    const { image$, sinks, currentCropper } = setup(t);
    t.after(() => sinks.dispose());
    const cropper = currentCropper();
    const checkBeforeReady = () => {
        assert.equal(cropper.move(10, 0), cropper);
        assert.equal(cropper.zoom(0.1), cropper);
        assert.equal(cropper.zoomTo(2), cropper);
        assert.equal(cropper.rotate(90), cropper);
        assert.equal(cropper.scaleX(-1), cropper);
        assert.equal(cropper.scaleY(-1), cropper);
    };

    checkBeforeReady();
    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    checkBeforeReady();
    finishLoading(cropper, 320, 240);

    const { left, top, width } = cropper.getCanvasData();
    assert.equal(cropper.move(10, 0), cropper);
    assert.equal(cropper.getCanvasData().left, left + 10);
    assert.equal(cropper.getCanvasData().top, top);
    assert.equal(cropper.zoom(0.1), cropper);
    assert.equal(cropper.getCanvasData().width, width * 1.1);
    assert.equal(cropper.rotate(90).scaleX(-1).scaleY(-1), cropper);
    const { rotate, scaleX, scaleY } = cropper.getImageData();
    assert.deepEqual({ rotate, scaleX, scaleY }, { rotate: 90, scaleX: -1, scaleY: -1 });
});

test("zooms to an absolute ratio and keeps the supplied pivot fixed", async t => {
    const { window, element, image$, sinks, currentCropper } = setup(t);
    t.after(() => sinks.dispose());
    const cropper = currentCropper();
    await loadSizedImage(window, element, image$, cropper);

    assert.equal(cropper.zoomTo(2), cropper);
    const { left, top, width } = cropper.getCanvasData();
    assert.equal(width, 640);
    assert.equal(cropper.zoomTo(3, { x: left, y: top }), cropper);
    const zoomed = cropper.getCanvasData();
    assert.equal(zoomed.width, 960);
    assert.equal(zoomed.left, left);
    assert.equal(zoomed.top, top);
});

for (const [name, transform, width, height] of [
    ["rotation", cropper => cropper.rotate(90), 240, 320],
    ["scaling", cropper => cropper.scaleX(2), 640, 240]
]) {
    test(`keeps zoom and PNG dimensions consistent after ${name} from zoom$`, async t => {
        const export$ = Stream.never();
        const { window, element, image$, sinks, currentCropper } = setup(t, export$, { autoCropArea: 1 });
        t.after(sinks.dispose);
        const cropper = currentCropper();
        await loadSizedImage(window, element, image$, cropper);
        cropper.crop();
        const results = [];
        sinks.exportResult$.addListener({ next: result => results.push(result) });
        trackExportCanvases(t, window, cropper.image, () => createCanvas(320, 240));
        sinks.zoom$.take(1).addListener({ next: () => transform(cropper) });

        for (const ratio of [2, 4]) {
            cropper.zoomTo(ratio);
            const canvas = cropper.getCanvasData();
            assert.deepEqual([canvas.naturalWidth, canvas.naturalHeight], [width, height]);
            assert.deepEqual([canvas.width, canvas.height], [width * ratio, height * ratio]);
            const image = cropper.getImageData();
            assert.deepEqual([image.width, image.height], [320 * ratio, 240 * ratio]);

            export$.shamefullySendNext(null);
            await setImmediate();
            const result = results.shift();
            assert.equal(result.ok, true);
            await decodePixels(result.blob, 320 / ratio, 240 / ratio);
        }
    });
}

test("applies setData rotation after a wheel zoom", async t => {
    const { window, element, image$, sinks, currentCropper } = setup(t, undefined, { wheelZoomRatio: 1 });
    t.after(sinks.dispose);
    const cropper = currentCropper();
    await loadSizedImage(window, element, image$, cropper);
    sinks.zoom$.take(1).addListener({ next: () => cropper.setData({ rotate: 90 }) });

    cropper.cropper.dispatchEvent(new window.WheelEvent("wheel", { deltaY: -1 }));
    const { width, height } = cropper.getCanvasData();
    assert.deepEqual([width, height], [480, 640]);
});

test("applies queued transforms in order when a zoom$ listener cancels the zoom", async t => {
    const { window, element, image$, sinks, currentCropper } = setup(t);
    t.after(sinks.dispose);
    const cropper = currentCropper();
    await loadSizedImage(window, element, image$, cropper);
    sinks.zoom$.take(1).addListener({
        next: event => {
            cropper.rotateTo(45).rotate(45).scale(2, 2).scaleY(1);
            event.preventDefault();
        }
    });

    cropper.zoom(1);
    const { width, height } = cropper.getCanvasData();
    assert.deepEqual([Math.round(width), Math.round(height)], [240, 640]);
});

for (const pivot of [undefined, { x: 160, y: 120 }]) {
    test(`preserves the selected PNG after zero zoom with ${pivot ? "a center pivot" : "zoomAroundCenter"}`, async t => {
        const export$ = Stream.never();
        const { window, element, image$, sinks, currentCropper } = setup(t, export$, {
            viewMode: 0,
            zoomAroundCenter: !pivot
        });
        t.after(() => sinks.dispose());
        const cropper = currentCropper();
        await loadSizedImage(window, element, image$, cropper);
        const selection = { x: 20, y: 30, width: 40, height: 50 };
        cropper.crop().setData(selection);
        const source = createCanvas(320, 240);
        const context = source.getContext("2d");
        context.fillStyle = "#00ff00";
        context.fillRect(20, 30, 40, 50);
        trackExportCanvases(t, window, cropper.image, () => source);

        assert.equal(cropper.zoomTo(0, pivot).zoomTo(1, pivot), cropper);
        const { left, top, width, height } = cropper.getCanvasData();
        assert.deepEqual([left, top, width, height], [0, 0, 320, 240]);
        const data = cropper.getData();
        assert.deepEqual({ x: data.x, y: data.y, width: data.width, height: data.height }, selection);

        const results = [];
        sinks.exportResult$.addListener({ next: result => results.push(result) });
        export$.shamefullySendNext(null);
        await setImmediate();
        await assertGreenCrop(results[0]);
    });
}

test("positive zoom respects minimum canvas dimensions", async t => {
    const { window, element, image$, sinks, currentCropper } = setup(t, undefined, { minCanvasWidth: 160 });
    t.after(() => sinks.dispose());
    const cropper = currentCropper();
    await loadSizedImage(window, element, image$, cropper);

    cropper.zoomTo(0.25);
    const { width, height } = cropper.getCanvasData();
    assert.deepEqual([width, height], [160, 120]);
});

test("ignores canvas updates before readiness and applies them after loading", async t => {
    const { document, CropperComponent } = setupDOM(t);
    const element = document.querySelector("#cropper-image");
    const image$ = Stream.never();
    const sinks = CropperComponent({ DOM: {}, image$, props$: Stream.of(null) });
    t.after(() => sinks.dispose());
    let cropper;
    sinks.cropper$.addListener({
        next: instance => {
            cropper = instance;
            assert.equal(instance.setCanvasData({ left: 50 }), instance);
        }
    });
    mountImage(sinks, element);
    assert.deepEqual(cropper.getCanvasData(), {});

    Object.defineProperties(element.parentNode, {
        offsetWidth: { value: 640 },
        offsetHeight: { value: 480 }
    });
    image$.shamefullySendNext("selected.png");
    await Promise.resolve();
    finishLoading(cropper, 320, 240);
    assert.equal(cropper.getCanvasData().left, 0);
    assert.equal(cropper.setCanvasData({ left: 10, width: 240 }), cropper);
    const { left, width, height } = cropper.getCanvasData();
    assert.deepEqual({ left, width, height }, { left: 10, width: 240, height: 180 });
});

for (const [port, crossOrigin] of [
    [8443, null],
    [9443, "anonymous"]
]) {
    test(`checks the IPv6 image origin when cloning from port ${port}`, t => {
        const url = `https://[::1]:${port}/photo.jpg?signature=abc`;
        t.mock.method(Date, "now", () => 123456789);
        const { sinks, currentCropper } = setup(t, undefined, {
            documentUrl: "https://[::1]:8443/editor",
            initialImage: url,
            checkCrossOrigin: true
        });
        t.after(() => sinks.dispose());

        const { image } = currentCropper();
        assert.equal(image.src, crossOrigin ? `${url}&timestamp=123456789` : url);
        assert.equal(image.crossOrigin, crossOrigin);
    });
}

test("clones inline images without parsing their data URL for cross-origin checks", t => {
    const initialImage = "data:image/png;base64,AAAA";
    const parse = t.mock.method(globalThis, "URL");
    const { currentCropper, sinks } = setup(t, undefined, { initialImage, checkCrossOrigin: true });
    t.after(() => sinks.dispose());

    const { image } = currentCropper();
    assert.equal(image.src, initialImage);
    assert.equal(image.crossOrigin, null);
    assert.ok(!parse.mock.calls.some(call => call.arguments[0] === initialImage));
});

for (const [checkCrossOrigin, crossOrigin, expected] of [
    [true, null, "anonymous"],
    [true, "use-credentials", "use-credentials"],
    [false, null, null]
]) {
    test(`sets crossOrigin=${expected} before sizing initial and replacement images`, t => {
        const { window, document, CropperComponent } = setupDOM(t, "https://app.test/");
        const element = document.querySelector("#cropper-image");
        if (crossOrigin) element.crossOrigin = crossOrigin;
        const modes = new WeakMap();
        const { set } = Object.getOwnPropertyDescriptor(window.HTMLImageElement.prototype, "src");
        t.mock.setter(window.HTMLImageElement.prototype, "src", function (url) {
            modes.set(this, this.crossOrigin);
            set.call(this, url);
        });

        const sinks = CropperComponent({
            DOM: {},
            image$: Stream.of("https://images.test/initial.png"),
            props$: Stream.of({ checkCrossOrigin, checkOrientation: false })
        });
        t.after(() => sinks.dispose());
        mountImage(sinks, element);
        const { cropper } = element;
        const initial = finishLoading(cropper, 320, 240);
        assert.equal(modes.get(initial), expected);

        cropper.replace("https://images.test/replacement.png");
        const replacement = finishLoading(cropper, 640, 480);
        assert.notEqual(replacement, initial);
        assert.equal(modes.get(replacement), expected);
    });
}

test("uses the latest cross-origin image in previews after an early same-size replacement", t => {
    const firstURL = "https://example.test/first.png";
    const secondURL = "https://example.test/second.png";
    const { document, element, sinks, currentCropper } = setup(t, undefined, {
        initialImage: firstURL,
        checkCrossOrigin: true,
        autoCrop: true,
        preview: ".preview"
    });
    t.after(() => sinks.dispose());
    const preview = document.createElement("div");
    preview.className = "preview";
    document.body.append(preview);

    const cropper = currentCropper();
    assert.equal(cropper.image.crossOrigin, "anonymous");
    assert.equal(new URL(cropper.image.src).pathname, "/first.png");
    assert.equal(cropper.ready, false);

    assert.equal(cropper.replace(secondURL, true), cropper);
    finishLoading(cropper, 320, 240);

    assert.equal(cropper.ready, true);
    for (const selector of [".cropper-canvas img", ".cropper-view-box img", ".preview img"]) {
        const image = document.querySelector(selector);
        assert.equal(new URL(image.src).pathname, "/second.png", selector);
        assert.equal(image.crossOrigin, "anonymous", selector);
    }

    const images = document.querySelectorAll(".cropper-canvas img, .cropper-view-box img, .preview img");
    element.referrerPolicy = "no-referrer";
    cropper.replace("https://example.test/third.png", true);
    assert.deepEqual(
        [...images].map(image => image.referrerPolicy),
        Array(3).fill("no-referrer")
    );

    element.referrerPolicy = "";
    cropper.replace("https://example.test/fourth.png", true);
    assert.deepEqual(
        [...images].map(image => image.referrerPolicy),
        Array(3).fill("")
    );
});

test("applies and clears replacement policies before active and restored previews load", t => {
    const { window, document, element, sinks, currentCropper } = setup(t, undefined, {
        initialImage: "https://example.test/first.png",
        preview: ".preview"
    });
    t.after(() => sinks.dispose());
    const active = document.createElement("div");
    const shared = document.createElement("div");
    active.className = shared.className = "preview";
    document.body.append(active, shared);
    const cropper = currentCropper();
    finishLoading(cropper, 320, 240);

    const images = [active.firstChild, shared.firstChild];
    const requests = [];
    const { set } = Object.getOwnPropertyDescriptor(window.HTMLImageElement.prototype, "src");
    t.mock.setter(window.HTMLImageElement.prototype, "src", function (url) {
        if (images.includes(this)) requests.push([this, url, this.referrerPolicy]);
        set.call(this, url);
    });

    for (const [file, policy] of [
        ["second.png", "no-referrer"],
        ["third.png", ""]
    ]) {
        const visible = document.createElement("img");
        visible.referrerPolicy = "origin";
        visible.src = "https://example.test/visible.png";
        const handle = attachPreviews([shared], { viewBoxImage: visible, preview() {} }, () => visible);
        const url = `https://example.test/${file}`;
        element.referrerPolicy = policy;
        cropper.replace(url, true);
        assert.deepEqual(requests.splice(0), [[images[0], url, policy]]);
        assert.equal(shared.firstChild, visible);
        assert.equal(visible.referrerPolicy, "origin");
        assert.equal(visible.src, "https://example.test/visible.png");

        cropper.viewBoxImage.referrerPolicy = "origin";
        handle.release();
        assert.equal(shared.firstChild, images[1]);
        assert.deepEqual(requests.splice(0), [[images[1], url, policy]]);
    }
});

function setupPixelExport(t, aspectRatio$) {
    const firstURL = "https://example.test/first.png";
    const secondURL = "https://example.test/second.png";
    const export$ = Stream.never();
    const ready = t.mock.fn();
    const { window, element, image$, sinks, currentCropper } = setup(t, export$, {
        initialImage: firstURL,
        aspectRatio$,
        checkCrossOrigin: false,
        ready
    });
    t.after(() => sinks.dispose());
    const cropper = currentCropper();
    finishLoading(cropper, 320, 240);
    assert.equal(ready.mock.callCount(), 1);
    cropper.crop().setData({ x: 20, y: 30, width: 40, height: 50 });
    const first = createCanvas(320, 240);
    const second = createCanvas(320, 240);
    first.getContext("2d").fillRect(0, 0, 320, 240);
    const context = second.getContext("2d");
    context.fillStyle = "#00ff00";
    context.fillRect(20, 30, 40, 50);

    const captures = [];
    trackExportCanvases(
        t,
        window,
        () => cropper.image,
        image => {
            const currentSrc = image.currentSrc || image.src;
            captures.push(currentSrc);
            return currentSrc === firstURL ? first : second;
        }
    );
    const results = [];
    sinks.exportResult$.addListener({ next: result => results.push(result) });
    const requestExport = async () => {
        export$.shamefullySendNext(null);
        await setImmediate();
        assert.equal(results.length, 1);
        return results.pop();
    };

    return { window, element, image$, sinks, cropper, ready, firstURL, secondURL, captures, requestExport };
}

async function assertGreenCrop(result) {
    assert.equal(result.ok, true);
    const pixels = await decodePixels(result.blob, 40, 50);
    assert.deepEqual(Buffer.from(pixels), Buffer.alloc(40 * 50 * 4, Buffer.from([0, 255, 0, 255])));
}

for (const entryPoint of ["image$", "replace() in a crop listener"]) {
    test(`blocks PNG capture while a replacement via ${entryPoint} is queued`, async t => {
        const { image$, sinks, cropper, secondURL, captures, requestExport } = setupPixelExport(t);
        let pending;
        if (entryPoint === "image$") {
            image$.shamefullySendNext(secondURL);
            pending = requestExport();
        } else {
            sinks.crop$.take(1).addListener({
                next() {
                    cropper.replace(secondURL);
                    pending = requestExport();
                }
            });
            cropper.setData({ x: 21 });
        }

        assert.deepEqual(await pending, { ok: false, reason: "not-ready" });
        assert.deepEqual(captures, []);
        finishLoading(cropper, 320, 240);
        cropper.crop().setData({ x: 20, y: 30, width: 40, height: 50 });
        await assertGreenCrop(await requestExport());
        assert.deepEqual(captures, [secondURL]);
    });
}

test("retries PNG export after a duplicate URL microtask without another ready event", async t => {
    const { image$, firstURL, ready, requestExport } = setupPixelExport(t);
    image$.shamefullySendNext(firstURL);
    assert.deepEqual(await requestExport(), { ok: false, reason: "not-ready" });
    assert.equal((await requestExport()).ok, true);
    assert.equal(ready.mock.callCount(), 1);
});

test("allows exports after a queued replacement is superseded by the current image", async t => {
    const { image$, firstURL, secondURL, captures, requestExport } = setupPixelExport(t);
    image$.shamefullySendNext(secondURL);
    image$.shamefullySendNext(firstURL);
    await Promise.resolve();
    assert.equal((await requestExport()).ok, true);
    assert.deepEqual(captures, [firstURL]);
});

function setupSameSizeSwap(t, aspectRatio$) {
    const fixture = setupPixelExport(t, aspectRatio$);
    const clone = fixture.cropper.image;

    // Model a pending browser request that can still draw the previous decoded image.
    Object.defineProperties(clone, {
        currentSrc: { value: fixture.firstURL, writable: true },
        complete: { value: true, writable: true },
        naturalWidth: { value: 320 }
    });
    const finishSwap = () => {
        clone.currentSrc = fixture.secondURL;
        clone.complete = true;
        clone.dispatchEvent(new fixture.window.Event("load"));
    };
    return { ...fixture, clone, finishSwap };
}

test("applies each ratio change while a same-size replacement is pending", t => {
    const aspectRatio$ = Stream.never();
    const { cropper, sinks, secondURL, finishSwap } = setupSameSizeSwap(t, aspectRatio$);
    const ratios = [];
    sinks.crop$.addListener({ next: ({ detail }) => ratios.push(detail.width / detail.height) });

    cropper.replace(secondURL, true);
    aspectRatio$.shamefullySendNext(1);
    assert.deepEqual(ratios, [1]);
    aspectRatio$.shamefullySendNext(2);
    assert.deepEqual(ratios, [1, 2]);

    finishSwap();
    const { width, height } = cropper.getCropBoxData();
    assert.equal(width / height, 2);
    assert.deepEqual(ratios, [1, 2]);
});

test("waits for a same-size replacement before exporting the original crop", async t => {
    const { window, element, cropper, ready, secondURL, requestExport, clone, finishSwap } = setupSameSizeSwap(t);
    const cropBox = cropper.getCropBoxData();
    const original = await requestExport();
    assert.equal(original.ok, true);
    const originalPixels = await decodePixels(original.blob, 40, 50);
    assert.deepEqual(Buffer.from(originalPixels), Buffer.alloc(40 * 50 * 4, Buffer.from([0, 0, 0, 255])));

    cropper.replace(secondURL, true);
    assert.equal(element.src, secondURL);
    assert.equal(cropper.image, clone);
    clone.dispatchEvent(new window.Event("load"));
    assert.deepEqual(await requestExport(), { ok: false, reason: "not-ready" });

    clone.complete = false;
    assert.deepEqual(await requestExport(), { ok: false, reason: "not-ready" });
    finishSwap();

    assert.equal(cropper.sizingImage, undefined);
    assert.deepEqual(cropper.getCropBoxData(), cropBox);
    const result = await requestExport();
    assert.equal(ready.mock.callCount(), 1);
    await assertGreenCrop(result);
});

test("keeps the loaded crop exportable after skipping a queued duplicate and changing the base URL", async t => {
    const { cropper, image$, requestExport } = setupPixelExport(t);
    const base = loadWithQueuedDuplicate(cropper, image$);
    assert.deepEqual(await requestExport(), { ok: false, reason: "not-ready" });

    base.href = "https://example.test/after/";
    assert.notEqual(cropper.image.currentSrc, cropper.image.src);
    await assertGreenCrop(await requestExport());
});

test("reports only the current same-size failure and retries its URL", async t => {
    const { window, element, image$, sinks, currentCropper, error } = setup(t, undefined, {
        initialImage: "first.png"
    });
    t.after(sinks.dispose);
    const cropper = currentCropper();
    finishLoading(cropper, 320, 240);
    const clone = cropper.image;
    let complete = false;
    Object.defineProperty(clone, "complete", { get: () => complete });

    cropper.replace("superseded.png", true);
    cropper.replace("retry.png", true);
    clone.dispatchEvent(new window.Event("error"));
    assert.equal(error.mock.callCount(), 0);

    complete = true;
    element.dispatchEvent(new window.Event("error"));
    assert.equal(error.mock.callCount(), 0);
    const failure = new window.Event("error");
    clone.dispatchEvent(failure);
    clone.dispatchEvent(new window.Event("error"));
    assertCropperError(error, element, failure);

    image$.shamefullySendNext("retry.png");
    await Promise.resolve();
    assert.notEqual(cropper.image, clone);
    assert.equal(cropper.image.getAttribute("src"), "retry.png");
    finishLoading(cropper, 320, 240);
    assert.equal(cropper.ready, true);
});

test("exposes geometry as the image becomes ready and a crop is selected or cleared", t => {
    const { element, currentCropper } = setup(t, undefined, { initialImage: "initial.png" });
    const cropper = currentCropper();
    assert.deepEqual(cropper.getImageData(), {});
    assert.deepEqual(cropper.getContainerData(), {});
    assert.deepEqual(cropper.getCanvasData(), {});
    assert.deepEqual(cropper.getCropBoxData(), {});

    Object.defineProperties(element.parentNode, {
        offsetWidth: { value: 640 },
        offsetHeight: { value: 480 }
    });
    finishLoading(cropper, 320, 240);
    const { naturalWidth, naturalHeight } = cropper.getImageData();
    assert.deepEqual({ naturalWidth, naturalHeight }, { naturalWidth: 320, naturalHeight: 240 });
    assert.deepEqual(cropper.getContainerData(), { width: 640, height: 480 });
    assert.equal(cropper.getCanvasData().naturalWidth, 320);
    assert.equal(cropper.getCanvasData().naturalHeight, 240);
    assert.deepEqual(cropper.getCropBoxData(), {});

    cropper.crop().setCropBoxData({ width: 100, height: 80 });
    const { width, height } = cropper.getCropBoxData();
    assert.equal(width, 100);
    assert.equal(height, 80);

    assert.deepEqual(cropper.clear().getCropBoxData(), {});
    assert.equal(cropper.getCanvasData().naturalWidth, 320);
});

const replacementUrl = "data:image/png;base64,AAA";

const replaceMalformedImageOnMount = t =>
    setup(t, undefined, {
        initialImage: "data:image/jpeg;base64,A",
        checkOrientation: true,
        onMount: cropper => cropper.replace(replacementUrl)
    });

test("reports only the replacement failure when a mount subscriber replaces a malformed JPEG", async t => {
    const { window, currentCropper, error } = replaceMalformedImageOnMount(t);
    const clone = currentCropper().image;
    await Promise.resolve();
    assert.equal(error.mock.callCount(), 0);

    const failure = new window.Event("error");
    clone.dispatchEvent(failure);
    clone.dispatchEvent(new window.Event("error"));
    assert.equal(error.mock.callCount(), 1);
    assert.equal(error.mock.calls[0].arguments[0].detail, failure);
});

test("deduplicates the URL after a mount subscriber replaces a malformed JPEG successfully", async t => {
    const { currentCropper, image$, error } = replaceMalformedImageOnMount(t);
    const cropper = currentCropper();
    const clone = cropper.image;
    await Promise.resolve();
    finishLoading(cropper, 320, 240);

    image$.shamefullySendNext(replacementUrl);
    await Promise.resolve();
    assert.equal(cropper.image, clone);
    assert.equal(cropper.ready, true);
    assert.equal(error.mock.callCount(), 0);
});

test("reports a malformed initial JPEG and readies the error callback fallback on the same element", async t => {
    mockBase64Decoder(t, () => {
        throw new SyntaxError();
    });
    const { document, CropperComponent } = setupDOM(t);
    const Cropper = require("cropperjs");
    const destroy = t.mock.method(Cropper.prototype, "destroy");
    const element = document.querySelector("#cropper-image");
    const replacements$ = Stream.never();
    const validUrl =
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==";
    const error = t.mock.fn(() => replacements$.shamefullySendNext(validUrl));
    const sinks = CropperComponent({
        DOM: {},
        image$: Stream.merge(Stream.of("data:image/jpeg;base64,A"), replacements$),
        props$: Stream.of({ checkOrientation: true, error })
    });
    const croppers = [];
    const errors = [];
    sinks.cropper$.addListener({ next: cropper => croppers.push(cropper), error: error => errors.push(error) });
    const ready = t.mock.fn();
    element.addEventListener("ready", ready);

    assert.doesNotThrow(() => mountImage(sinks, element));
    assert.deepEqual(errors, []);
    assert.equal(destroy.mock.callCount(), 1);
    assert.equal(croppers.length, 1);
    const [cropper] = croppers;
    assert.notEqual(cropper, destroy.mock.calls[0].this);
    assert.equal(cropper, element.cropper);
    assert.equal(ready.mock.callCount(), 0);

    await Promise.resolve();
    assert.equal(error.mock.callCount(), 1);
    assert.equal(error.mock.calls[0].this, element);
    assert.equal(error.mock.calls[0].arguments[0].detail.name, "InvalidCharacterError");
    await Promise.resolve();
    assert.equal(element.src, validUrl);
    finishLoading(cropper, 320, 240);
    assert.equal(ready.mock.callCount(), 1);
    assert.equal(cropper.ready, true);
    assert.equal(error.mock.callCount(), 1);
    assert.deepEqual(errors, []);
});

test("stops a failed clone exactly once and removes it before the error callback", t => {
    const { window, currentCropper, error } = setup(t, undefined, { initialImage: "failed.png" });
    const cropper = currentCropper();
    const clone = cropper.image;
    const stop = t.mock.method(cropper, "stop");
    error.mock.mockImplementation(() => clone.isConnected);

    assert.equal(clone.isConnected, true);
    clone.dispatchEvent(new window.Event("error"));

    assert.equal(stop.mock.callCount(), 1);
    assert.equal(error.mock.callCount(), 1);
    assert.equal(error.mock.calls[0].result, false);
});

test("disposes safely from the clone load error callback", async t => {
    const { window, element, image$, sinks, currentCropper, error } = setup(t);
    const failures = [];
    window.addEventListener("error", event => {
        if (!(event instanceof window.ErrorEvent)) return;
        failures.push(event.error);
        event.preventDefault();
    });
    error.mock.mockImplementation(() => {
        image$.shamefullySendNext("fallback.png");
        sinks.dispose();
    });

    image$.shamefullySendNext("failed.png");
    await Promise.resolve();
    const cropper = currentCropper();
    const replace = t.mock.method(cropper, "replace");
    const failedClone = cropper.image;
    assert.equal(failedClone.isConnected, true);
    element.removeEventListener("error", cropper.options.error);
    const failure = new window.Event("error");
    failedClone.dispatchEvent(failure);
    assertCropperError(error, element, failure);

    await Promise.resolve();
    assert.deepEqual(failures, []);
    assert.equal(replace.mock.callCount(), 0);
    assert.equal(failedClone.isConnected, false);
    assert.equal(element.cropper, undefined);
    assert.equal(element.nextElementSibling, null);
});

test("readies a new cropper when the clone error callback remounts the original element", async t => {
    const { window, document, element, image$, sinks, currentCropper, error } = setup(t);
    const otherElement = document.createElement("img");
    element.parentNode.append(otherElement);
    image$.shamefullySendNext("failed.png");
    await Promise.resolve();
    const failedCropper = currentCropper();
    const failedClone = failedCropper.image;
    error.mock.mockImplementation(() => {
        mountImage(sinks, otherElement);
        image$.shamefullySendNext("recovered.png");
        mountImage(sinks, element);
    });

    failedClone.dispatchEvent(new window.Event("error"));
    await Promise.resolve();

    const remountedCropper = currentCropper();
    assert.equal(error.mock.callCount(), 1);
    assert.equal(failedClone.isConnected, false);
    assert.equal(otherElement.cropper, undefined);
    assert.notEqual(remountedCropper, failedCropper);
    assert.equal(element.cropper, remountedCropper);
    assert.equal(remountedCropper.image.getAttribute("src"), "recovered.png");
    finishLoading(remountedCropper, 320, 240);
    assert.equal(remountedCropper.ready, true);
});

test("retries the same URL after a clone load failure without an error callback", async t => {
    const { window, element, image$, currentCropper } = setup(t, undefined, { error: undefined });
    const cropper = currentCropper();
    const ready = t.mock.fn();
    const replace = t.mock.method(cropper, "replace");
    element.addEventListener("ready", ready);

    const url = "retry.png";
    image$.shamefullySendNext(url);
    await Promise.resolve();
    const failedClone = cropper.image;
    failedClone.dispatchEvent(new window.Event("error"));
    assert.equal(failedClone.isConnected, false);
    assert.equal(ready.mock.callCount(), 0);

    image$.shamefullySendNext(url);
    await Promise.resolve();
    assert.equal(replace.mock.callCount(), 2);
    const retryClone = cropper.image;
    assert.notEqual(retryClone, failedClone);
    assert.equal(retryClone.getAttribute("src"), url);
    finishLoading(cropper, 320, 240);

    assert.equal(cropper.ready, true);
    assert.equal(ready.mock.callCount(), 1);
    image$.shamefullySendNext(url);
    await Promise.resolve();
    assert.equal(replace.mock.callCount(), 2);
    assert.equal(cropper.image, retryClone);
    assert.equal(ready.mock.callCount(), 1);
});

test("only loads the latest fallback emitted during a clone load error", async t => {
    const ready = t.mock.fn();
    const { window, image$, currentCropper } = setup(t, undefined, {
        initialImage: "failed.png",
        ready,
        error() {
            image$.shamefullySendNext("first.png");
            image$.shamefullySendNext("second.png");
            image$.shamefullySendNext("final.png");
        }
    });
    const cropper = currentCropper();
    const replace = t.mock.method(cropper, "replace");

    cropper.image.dispatchEvent(new window.Event("error"));
    assert.equal(replace.mock.callCount(), 0);
    await Promise.resolve();
    assert.deepEqual(
        replace.mock.calls.map(call => call.arguments),
        [["final.png"]]
    );
    assert.equal(cropper.image.getAttribute("src"), "final.png");

    finishLoading(cropper, 320, 240);
    assert.equal(cropper.ready, true);
    assert.equal(ready.mock.callCount(), 1);
});

test("discards clone error fallbacks when the exposed cropper is destroyed", async t => {
    const { window, image$, currentCropper } = setup(t, undefined, {
        initialImage: "failed.png",
        error() {
            cropper.replace("fallback.png", true);
            cropper.destroy();
            image$.shamefullySendNext("after-destroy.png");
        }
    });
    const cropper = currentCropper();
    const replace = t.mock.method(cropper, "replace");

    cropper.image.dispatchEvent(new window.Event("error"));
    await Promise.resolve();

    assert.equal(replace.mock.callCount(), 1);
    assert.deepEqual(replace.mock.calls[0].arguments, ["fallback.png", true]);
    assert.equal(cropper.image, null);
});

const teardownPaths = [
    ["unmount", unmountImage],
    ["disposal", sinks => sinks.dispose()],
    ["public destroy", (_sinks, cropper) => cropper.destroy()]
];

test("discards queued error fallbacks on teardown", async t => {
    for (const [name, remove] of teardownPaths) {
        await t.test(name, async t => {
            const { window, image$, sinks, currentCropper, error } = setup(t, undefined, {
                initialImage: "failed.png"
            });
            const cropper = currentCropper();
            const replace = t.mock.method(cropper, "replace");
            error.mock.mockImplementation(() => image$.shamefullySendNext("fallback.png"));

            cropper.image.dispatchEvent(new window.Event("error"));
            assert.equal(error.mock.callCount(), 1);
            remove(sinks, cropper);
            await Promise.resolve();

            assert.equal(replace.mock.callCount(), 0);
        });
    }
});

test("removes both sizing images and their callbacks on teardown", async t => {
    for (const [name, remove] of teardownPaths) {
        await t.test(name, t => {
            const { window, document, element, sinks, currentCropper, error } = setup(t, undefined, {
                initialImage: "initial.png"
            });
            const cropper = currentCropper();
            const clone = cropper.image;
            clone.dispatchEvent(new window.Event("load"));
            const { sizingImage } = cropper;
            const ready = t.mock.fn();
            element.addEventListener("ready", ready);
            assert.ok(clone.isConnected && sizingImage.isConnected);

            remove(sinks, cropper);
            assert.deepEqual([...document.images], [element]);
            assert.equal(cropper.sizing, false);
            assert.equal(cropper.image, null);
            assert.equal(cropper.sizingImage, undefined);
            for (const image of [clone, sizingImage]) {
                assert.equal(image.onload, null);
                assert.equal(image.onerror, null);
                image.dispatchEvent(new window.Event("load"));
                image.dispatchEvent(new window.Event("error"));
            }
            assert.equal(cropper.destroy(), cropper);
            sinks.dispose();

            assert.deepEqual([...document.images], [element]);
            assert.equal(ready.mock.callCount(), 0);
            assert.equal(error.mock.callCount(), 0);
        });
    }
});

test("exports the restored selection from the first crop notification", async t => {
    const savedCrop = { x: 20, y: 30, width: 100, height: 80 };
    const export$ = Stream.never();
    const { window, image$, sinks, currentCropper } = setup(t, export$, { data: savedCrop, autoCrop: true });
    t.after(() => sinks.dispose());
    assert.equal(currentCropper(), undefined);

    const results = [];
    sinks.exportResult$.addListener({ next: result => results.push(result) });
    const crops = [];
    sinks.crop$.addListener({
        next: ({ detail: { x, y, width, height } }) => {
            crops.push({ x, y, width, height });
            if (crops.length === 1) export$.shamefullySendNext(null);
        }
    });
    image$.shamefullySendNext("first.png");
    const cropper = currentCropper();
    trackExportCanvases(t, window, cropper.image, () => createCanvas(320, 240));
    finishLoading(cropper, 320, 240);

    assert.equal(cropper.ready, true);
    const { x, y, width, height } = cropper.getData(true);
    assert.deepEqual({ x, y, width, height }, savedCrop);
    await setImmediate();
    assert.equal(results[0].ok, true);
    await decodePixels(results[0].blob, savedCrop.width, savedCrop.height);
    assert.deepEqual(crops, [savedCrop]);
});

test("emits a single initial crop after applying saved rotation and scaling", t => {
    const data = { x: 20, y: 60, width: 100, height: 80, rotate: 90, scaleX: -1, scaleY: 1 };
    const { sinks, currentCropper } = setup(t, undefined, { initialImage: "first.png", autoCrop: true, data });
    t.after(() => sinks.dispose());
    const crops = [];
    sinks.crop$.addListener({ next: ({ detail }) => crops.push(detail) });

    finishLoading(currentCropper(), 320, 240);

    assert.deepEqual(crops, [data]);
});

test("restores a saved rectangle manually after the image is ready with autoCrop disabled", t => {
    const savedCrop = { x: 20, y: 30, width: 100, height: 80 };
    const { currentCropper } = setup(t, undefined, {
        initialImage: "initial.png",
        autoCrop: false,
        data: savedCrop
    });
    const cropper = currentCropper();
    finishLoading(cropper, 320, 240);

    assert.equal(cropper.ready, true);
    assert.deepEqual(cropper.getCropBoxData(), {});
    cropper.crop().setData(savedCrop);
    const { x, y, width, height } = cropper.getData(true);
    assert.deepEqual({ x, y, width, height }, savedCrop);
});

test("preserves the saved rectangle in the first crop and ready callback with a queued square ratio", t => {
    const savedCrop = { x: 20, y: 30, width: 100, height: 100 };
    const ready = t.mock.fn(event => event.currentTarget.cropper.getData(true));
    const { sinks, currentCropper } = setup(t, undefined, {
        initialImage: "first.png",
        autoCrop: true,
        data: savedCrop,
        aspectRatio$: Stream.of(1),
        ready
    });
    t.after(() => sinks.dispose());
    const crops = [];
    sinks.crop$.addListener({ next: ({ detail }) => crops.push(detail) });

    finishLoading(currentCropper(), 320, 240);

    assert.equal(currentCropper().options.aspectRatio, 1);
    assert.equal(crops.length, 1);
    assert.partialDeepStrictEqual(crops[0], savedCrop);
    assert.partialDeepStrictEqual(ready.mock.calls[0].result, savedCrop);
});

test("omits crop data transforms when rotation and scaling are disabled", t => {
    const savedCrop = { x: 20, y: 30, width: 100, height: 80 };
    const { currentCropper } = setup(t, undefined, {
        initialImage: "initial.png",
        data: savedCrop,
        autoCrop: true,
        rotatable: false,
        scalable: false
    });
    const cropper = currentCropper();
    finishLoading(cropper, 320, 240);

    assert.equal(cropper.ready, true);
    assert.deepEqual(cropper.getData(true), savedCrop);
});

test("restores saved crop data on initial image retry and resets it on replacement", async t => {
    const savedCrop = { x: 20, y: 30, width: 100, height: 80 };
    const initialImage = "first.png";
    const { window, image$, currentCropper } = setup(t, undefined, { data: savedCrop, initialImage, autoCrop: true });
    const cropper = currentCropper();

    cropper.image.dispatchEvent(new window.Event("error"));
    assert.equal(cropper.ready, false);
    image$.shamefullySendNext(initialImage);
    await Promise.resolve();
    finishLoading(cropper, 320, 240);

    assert.equal(cropper.ready, true);
    const { x, y, width, height } = cropper.getData(true);
    assert.deepEqual({ x, y, width, height }, savedCrop);

    image$.shamefullySendNext("second.png");
    await Promise.resolve();
    finishLoading(cropper, 320, 240);

    assert.equal(cropper.ready, true);
    const automaticCrop = { x: 32, y: 24, width: 256, height: 192, rotate: 0, scaleX: 1, scaleY: 1 };
    assert.deepEqual(cropper.getData(true), automaticCrop);

    image$.shamefullySendNext(initialImage);
    await Promise.resolve();
    finishLoading(cropper, 320, 240);
    assert.deepEqual(cropper.getData(true), automaticCrop);
});

test("isolates sizing images and binds both handlers before requesting initial and replacement URLs", t => {
    const { window, currentCropper } = setup(t, undefined, { initialImage: "initial.png" });
    const cropper = currentCropper();
    const requests = [];
    const { set } = Object.getOwnPropertyDescriptor(window.HTMLImageElement.prototype, "src");
    t.mock.setter(window.HTMLImageElement.prototype, "src", function (url) {
        if (this === cropper.sizingImage) {
            requests.push([
                url,
                this.style.display,
                this.style.getPropertyPriority("display"),
                typeof this.onload,
                typeof this.onerror
            ]);
        }
        set.call(this, url);
    });

    cropper.image.dispatchEvent(new window.Event("load"));
    cropper.replace("replacement.png");
    cropper.image.dispatchEvent(new window.Event("load"));

    assert.deepEqual(requests, [
        ["initial.png", "none", "important", "function", "function"],
        ["replacement.png", "none", "important", "function", "function"]
    ]);
});

function assertSizingImageReleased(image) {
    assert.equal(image.isConnected, false);
    assert.equal(image.onload, null);
    assert.equal(image.onerror, null);
}

test("releases the sizing image before a same-size replacement", t => {
    const { window, currentCropper } = setup(t, undefined, { initialImage: "initial.png" });
    const cropper = currentCropper();
    const clone = cropper.image;
    const initial = finishLoading(cropper, 320, 240);
    assertSizingImageReleased(initial);
    assert.equal(cropper.sizingImage, undefined);

    cropper.replace("replacement.png", true);
    clone.dispatchEvent(new window.Event("load"));
    assert.equal(cropper.image, clone);
    assert.equal(cropper.sizingImage, undefined);
});

test("preserves sizing started by a ready listener", t => {
    const { window, element, currentCropper } = setup(t, undefined, { initialImage: "initial.png" });
    const cropper = currentCropper();
    let sizingImageAtReady;
    let replacement;
    element.addEventListener(
        "ready",
        () => {
            sizingImageAtReady = cropper.sizingImage;
            cropper.replace("replacement.png");
            cropper.image.dispatchEvent(new window.Event("load"));
            replacement = cropper.sizingImage;
        },
        { once: true }
    );

    const initial = finishLoading(cropper, 320, 240);
    assert.equal(sizingImageAtReady, undefined);
    assertSizingImageReleased(initial);
    assert.equal(cropper.sizingImage, replacement);
    replacement.width = 640;
    replacement.height = 480;
    replacement.dispatchEvent(new window.Event("load"));
    assert.equal(cropper.getImageData().naturalWidth, 640);
    assertSizingImageReleased(replacement);
});

test("readies the cropper from a detached sizing image on iOS WebKit", t => {
    const ready = t.mock.fn();
    const { window, currentCropper, sinks } = setup(t, undefined, { initialImage: "initial.png", ready });
    t.after(() => sinks.dispose());
    t.mock.getter(window.navigator, "userAgent", () => "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15");
    const cropper = currentCropper();

    cropper.image.dispatchEvent(new window.Event("load"));
    const { sizingImage } = cropper;
    assert.equal(sizingImage.isConnected, false);
    assert.equal(sizingImage.src, cropper.image.src);
    assert.equal(ready.mock.callCount(), 0);

    sizingImage.width = 640;
    sizingImage.height = 480;
    sizingImage.dispatchEvent(new window.Event("load"));

    assertSizingImageReleased(sizingImage);
    assert.equal(cropper.sizingImage, undefined);
    assert.equal(ready.mock.callCount(), 1);
    assert.equal(cropper.getImageData().naturalWidth, 640);
    assert.equal(cropper.getImageData().naturalHeight, 480);
});

test("cleans up a failed sizing attempt for the initial image", async t => {
    const { window, document, element, image$, currentCropper, error } = setup(t, undefined, {
        initialImage: "initial.png"
    });
    const cropper = currentCropper();
    cropper.image.dispatchEvent(new window.Event("load"));
    const sizingError = new window.Event("error");
    error.mock.mockImplementation(() => image$.shamefullySendNext("initial.png"));
    element.removeEventListener("error", cropper.options.error);
    const sizingImage = cropper.sizingImage;
    sizingImage.dispatchEvent(sizingError);
    sizingImage.dispatchEvent(new window.Event("error"));

    assert.deepEqual([...document.images], [element]);
    assert.equal(cropper.sizing, false);
    assertCropperError(error, element, sizingError);

    await Promise.resolve();
    assert.equal(cropper.image.getAttribute("src"), "initial.png");
});

for (const event of ["load", "error"]) {
    test(`ignores a late sizing ${event} callback while measuring a replacement`, t => {
        const ready = t.mock.fn();
        const { window, currentCropper, error } = setup(t, undefined, { initialImage: "first.png", ready });
        const cropper = currentCropper();
        cropper.image.dispatchEvent(new window.Event("load"));
        const first = cropper.sizingImage;
        first.width = 320;
        first.height = 240;
        const lateCallback = first[`on${event}`];

        cropper.replace("next.png");
        cropper.image.dispatchEvent(new window.Event("load"));
        const replacement = cropper.sizingImage;
        lateCallback.call(first, new window.Event(event));
        assert.equal(ready.mock.callCount(), 0);
        assert.equal(error.mock.callCount(), 0);

        replacement.width = 640;
        replacement.height = 360;
        replacement.dispatchEvent(new window.Event("load"));
        assert.equal(ready.mock.callCount(), 1);
        assert.equal(cropper.getImageData().naturalWidth, 640);
        assert.equal(cropper.getImageData().naturalHeight, 360);
    });
}

test("cleans up failed and canceled sizing attempts and readies the latest replacement", async t => {
    const savedCrop = { x: 20, y: 30, width: 100, height: 80 };
    const { window, document, element, image$, currentCropper, error } = setup(t, undefined, { data: savedCrop });
    const ready = t.mock.fn();
    element.addEventListener("ready", ready);

    image$.shamefullySendNext("first.png");
    const cropper = currentCropper();
    assert.deepEqual(cropper.options.data, savedCrop);

    const malformedJpeg = "data:image/jpeg;base64,A";
    let currentImage = "first.png";
    for (const nextImage of ["second.png", malformedJpeg, "latest.png"]) {
        const clone = cropper.image;
        clone.dispatchEvent(new window.Event("load"));
        const sizingImage = cropper.sizingImage;
        assert.equal(clone.parentNode, element.parentNode);
        assert.equal(sizingImage.parentNode, document.body);

        image$.shamefullySendNext(currentImage);
        await Promise.resolve();
        assert.equal(cropper.image, clone);
        assert.equal(cropper.sizingImage, sizingImage);
        image$.shamefullySendNext("");
        assert.ok(sizingImage.isConnected);
        cropper.options.checkOrientation = nextImage === malformedJpeg;
        assert.doesNotThrow(() => image$.shamefullySendNext(nextImage));
        await Promise.resolve();
        assert.equal(cropper.options.data, null);
        assert.equal(clone.isConnected, false);
        assert.equal(sizingImage.isConnected, false);
        if (nextImage === malformedJpeg) {
            assert.equal(error.mock.callCount(), 1);
            assert.equal(error.mock.calls[0].arguments[0].detail.name, "InvalidCharacterError");
            error.mock.resetCalls();
        }
        sizingImage.dispatchEvent(new window.Event("load"));
        sizingImage.dispatchEvent(new window.Event("error"));
        assert.equal(error.mock.callCount(), 0);
        assert.equal(ready.mock.callCount(), 0);

        if (nextImage === malformedJpeg) {
            assert.equal(cropper.image, null);
            cropper.options.checkOrientation = false;
            image$.shamefullySendNext(currentImage);
            await Promise.resolve();
            assert.equal(cropper.image.getAttribute("src"), currentImage);
            image$.shamefullySendNext(nextImage);
            await Promise.resolve();
            assert.equal(cropper.image.getAttribute("src"), nextImage);
        }
        currentImage = nextImage;
    }

    const failedClone = cropper.image;
    failedClone.dispatchEvent(new window.Event("load"));
    const failedSizingImage = cropper.sizingImage;
    const sizingError = new window.Event("error");
    failedSizingImage.dispatchEvent(sizingError);
    failedSizingImage.dispatchEvent(new window.Event("error"));
    failedSizingImage.dispatchEvent(new window.Event("load"));
    assert.equal(error.mock.callCount(), 1);
    assert.equal(error.mock.calls[0].arguments[0].detail, sizingError);
    assert.equal(error.mock.calls[0].this, element);
    assert.equal(cropper.sizing, false);
    assert.equal(cropper.image, null);
    assert.deepEqual([...document.images], [element]);
    assert.equal(ready.mock.callCount(), 0);

    image$.shamefullySendNext("latest.png");
    await Promise.resolve();
    cropper.image.dispatchEvent(new window.Event("load"));
    const sizingImage = cropper.sizingImage;
    sizingImage.width = 320;
    sizingImage.height = 240;
    sizingImage.dispatchEvent(new window.Event("load"));
    sizingImage.dispatchEvent(new window.Event("error"));

    assert.equal(error.mock.callCount(), 1);
    assert.equal(ready.mock.callCount(), 1);
    assert.equal(cropper.ready, true);
    assert.equal(cropper.getImageData().naturalWidth, 320);
    assert.deepEqual(
        [...document.images].map(image => image.getAttribute("src")),
        ["latest.png", "latest.png", "latest.png"]
    );
});

test("readies the initial image and only replaces it with the latest URL emitted during its crop", async t => {
    const readyImages = [];
    const { window, element, image$, sinks, currentCropper } = setup(t, undefined, {
        autoCrop: true,
        autoCropArea: 1,
        aspectRatio$: Stream.of(0),
        ready() {
            readyImages.push([element.getAttribute("src"), currentCropper().getCroppedCanvas()?.width]);
        }
    });
    const cropper = currentCropper();
    Object.defineProperties(element.parentNode, {
        offsetWidth: { value: 640 },
        offsetHeight: { value: 480 }
    });
    t.mock.method(window.HTMLCanvasElement.prototype, "getContext", () => ({
        drawImage() {},
        fillRect() {},
        save() {},
        translate() {},
        rotate() {},
        scale() {},
        restore() {}
    }));
    sinks.crop$.take(1).addListener({
        next() {
            image$.shamefullySendNext("second.jpg");
            image$.shamefullySendNext("third.jpg");
            image$.shamefullySendNext("final.jpg");
        }
    });

    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    const replace = t.mock.method(cropper, "replace");
    finishLoading(cropper, 320, 240);
    assert.deepEqual(readyImages, [["first.png", 320]]);
    assert.equal(replace.mock.callCount(), 0);

    await setTimeout(0);
    assert.deepEqual(
        replace.mock.calls.map(call => call.arguments),
        [["final.jpg"]]
    );
    assert.equal(element.getAttribute("src"), "final.jpg");
    assert.deepEqual(readyImages, [["first.png", 320]]);
    finishLoading(cropper, 640, 240);
    await setTimeout(0);
    assert.deepEqual(readyImages, [
        ["first.png", 320],
        ["final.jpg", 640]
    ]);
});

test("forwards the original window blur event when it ends a crop handle drag", async t => {
    const { window, image$, sinks, currentCropper } = setup(t, undefined, { autoCrop: true });
    t.after(() => sinks.dispose());
    const cropper = currentCropper();
    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    finishLoading(cropper, 320, 240);

    const starts = t.mock.fn();
    const ends = t.mock.fn();
    sinks.cropStart$.addListener({ next: starts });
    sinks.cropEnd$.addListener({ next: ends });
    startCropHandleDrag(window, cropper);
    assert.equal(starts.mock.callCount(), 1);
    assert.equal(ends.mock.callCount(), 0);

    const blur = new window.FocusEvent("blur");
    window.dispatchEvent(blur);
    assert.equal(ends.mock.callCount(), 1);
    assert.strictEqual(ends.mock.calls[0].arguments[0].detail.originalEvent, blur);
});

function startCropHandleDrag(window, cropper) {
    const handle = cropper.cropBox.querySelector('[data-cropper-action="se"]');
    assert.ok(handle);
    handle.dispatchEvent(cropPointerDown(window));
}

const endCropHandleDrag = {
    "pointer release": window => window.document.dispatchEvent(new window.PointerEvent("pointerup")),
    "window blur": window => window.dispatchEvent(new window.FocusEvent("blur"))
};

Object.entries(endCropHandleDrag).forEach(([gestureEnd, endDrag]) => {
    test(`defers a crop-end ratio selection on ${gestureEnd} until all listeners see the ending crop`, t => {
        const aspectRatio$ = Stream.never();
        const { window, sinks, currentCropper } = setup(t, undefined, {
            initialImage: "first.png",
            autoCrop: true,
            aspectRatio: 1,
            aspectRatio$
        });
        t.after(() => sinks.dispose());
        const cropper = currentCropper();
        finishLoading(cropper, 320, 240);
        startCropHandleDrag(window, cropper);

        const liveRatio = () => {
            const { width, height } = cropper.getCropBoxData();
            return width / height;
        };
        const notifications = [];
        sinks.crop$.addListener({ next: () => notifications.push(["crop", liveRatio()]) });
        sinks.cropEnd$.addListener({ next: () => aspectRatio$.shamefullySendNext(2) });
        sinks.cropEnd$.addListener({ next: () => notifications.push(["cropend", liveRatio()]) });

        endDrag(window);

        assert.deepEqual(notifications, [
            ["cropend", 1],
            ["crop", 2]
        ]);
        assert.equal(liveRatio(), 2);
    });

    test(`defers a crop-end replacement on ${gestureEnd} until all listeners see the ending crop`, async t => {
        const { window, element, sinks, currentCropper } = setup(t, undefined, {
            initialImage: "first.png",
            autoCrop: true
        });
        t.after(() => sinks.dispose());
        const cropper = currentCropper();
        finishLoading(cropper, 320, 240);
        startCropHandleDrag(window, cropper);

        const endingBox = cropper.getCropBoxData();
        assert.ok(endingBox.width > 0);
        const observedBoxes = [];
        sinks.cropEnd$.addListener({ next: () => cropper.replace("second.png") });
        sinks.cropEnd$.addListener({ next: () => observedBoxes.push(cropper.getCropBoxData()) });

        endDrag(window);

        assert.deepEqual(observedBoxes, [endingBox]);
        assert.equal(element.getAttribute("src"), "first.png");
        await setTimeout(0);
        assert.equal(element.getAttribute("src"), "second.png");
        finishLoading(cropper, 640, 240);
        assert.equal(cropper.ready, true);
        assert.equal(cropper.getImageData().naturalWidth, 640);
    });
});

const firstDragReplacements = {
    streamed: ({ image$ }) => image$.shamefullySendNext("second.png"),
    imperative: ({ cropper }) => cropper.replace("second.png"),
    "same-size imperative": ({ cropper, image$ }) => {
        image$.shamefullySendNext("superseded.png");
        return cropper.replace("second.png", true);
    }
};

["streamed", "imperative"].forEach(entryPoint => {
    test(`defers ${entryPoint} replacement requested during pointer-down`, async t => {
        const ready = t.mock.fn();
        const { window, element, image$, sinks, currentCropper } = setup(t, undefined, {
            initialImage: "first.png",
            dragMode: "crop",
            ready
        });
        t.after(() => sinks.dispose());
        const cropper = currentCropper();
        finishLoading(cropper, 320, 240);
        const { dragBox } = cropper;
        const requestReplacement = t.mock.fn(() => firstDragReplacements[entryPoint]({ cropper, image$ }));
        sinks.cropStart$.take(1).addListener({ next: requestReplacement });

        dragBox.dispatchEvent(cropPointerDown(window));

        assert.equal(requestReplacement.mock.callCount(), 1);
        assert.equal(dragBox.isConnected, true);
        assert.equal(dragBox.classList.contains("cropper-modal"), true);
        assert.equal(element.getAttribute("src"), "first.png");
        assert.equal(ready.mock.callCount(), 1);

        await setTimeout(0);
        assert.equal(dragBox.isConnected, false);
        assert.equal(cropper.image.getAttribute("src"), "second.png");
        finishLoading(cropper, 640, 240);
        assert.equal(cropper.ready, true);
        assert.equal(ready.mock.callCount(), 2);
    });
});

test("destroy clears the cropper while cropstart still targets the image", t => {
    const { window, element, sinks, currentCropper } = setup(t, undefined, {
        initialImage: "first.png",
        dragMode: "crop"
    });
    t.after(() => sinks.dispose());
    const cropper = currentCropper();
    finishLoading(cropper, 320, 240);
    const destroy = t.mock.fn(event => {
        event.preventDefault();
        event.currentTarget.cropper.destroy();
        return [event.currentTarget, event.currentTarget.cropper];
    });
    sinks.cropStart$.take(1).addListener({ next: destroy });

    cropper.dragBox.dispatchEvent(cropPointerDown(window));

    assert.equal(destroy.mock.callCount(), 1);
    const [target, instance] = destroy.mock.calls[0].result;
    assert.equal(target, element);
    assert.equal(instance, undefined);
});

test("cancels the original cropstart event before pointer-down sets the drag action", t => {
    const { window, sinks, currentCropper } = setup(t, undefined, { initialImage: "first.png", dragMode: "crop" });
    t.after(() => sinks.dispose());
    const cropper = currentCropper();
    finishLoading(cropper, 320, 240);
    const { action, dragBox } = cropper;
    const cancel = t.mock.fn(event => event.preventDefault());
    sinks.cropStart$.take(1).addListener({ next: cancel });

    const pointerDown = cropPointerDown(window);
    dragBox.dispatchEvent(pointerDown);

    assert.equal(cancel.mock.callCount(), 1);
    const [cropStart] = cancel.mock.calls[0].arguments;
    assert.equal(cropStart.detail.originalEvent, pointerDown);
    assert.equal(cropStart.defaultPrevented, true);
    assert.equal(cropper.action, action);
    assert.equal(dragBox.classList.contains("cropper-modal"), false);
});

function cropPointerDown(window) {
    return new window.PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 20,
        clientY: 30,
        buttons: 1
    });
}

Object.entries(firstDragReplacements).forEach(([entryPoint, requestReplacement]) => {
    test(`defers replacement via the ${entryPoint} path while drawing the first crop with a preview`, async t => {
        const ready = t.mock.fn();
        const { window, document, element, image$, sinks, currentCropper } = setup(t, undefined, {
            preview: "#preview",
            ready
        });
        const preview = document.createElement("div");
        preview.id = "preview";
        document.body.append(preview);
        const uncaught = [];
        window.addEventListener("error", event => uncaught.push(event.error));
        const cropper = currentCropper();
        image$.shamefullySendNext("first.png");
        await Promise.resolve();
        finishLoading(cropper, 320, 240);
        assert.deepEqual(cropper.getCropBoxData(), {});
        assert.ok(preview.querySelector("img"));

        sinks.cropMove$.take(1).addListener({ next: event => event.preventDefault() });
        const pointer = (target, type, x, y, buttons = 1) =>
            target.dispatchEvent(
                new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, buttons })
            );
        pointer(cropper.dragBox, "pointerdown", 20, 30);
        pointer(document, "pointermove", 40, 50);
        assert.deepEqual(cropper.getCropBoxData(), {});

        const originalClone = cropper.image;
        let replacementResult;
        sinks.cropMove$.take(1).addListener({
            next() {
                replacementResult = requestReplacement({ cropper, image$ });
            }
        });
        pointer(document, "pointermove", 120, 110);
        pointer(document, "pointerup", 120, 110, 0);
        assert.deepEqual(uncaught, []);
        if (entryPoint !== "streamed") assert.equal(replacementResult, cropper);
        assert.ok(cropper.getCropBoxData().width > 0);
        assert.equal(element.getAttribute("src"), "first.png");

        await setTimeout(0);
        assert.equal(cropper.image.getAttribute("src"), "second.png");
        if (entryPoint === "same-size imperative") {
            assert.equal(cropper.image, originalClone);
            assert.equal(cropper.ready, true);
            assert.equal(ready.mock.callCount(), 1);
        } else {
            finishLoading(cropper, 640, 240);
            assert.equal(ready.mock.callCount(), 2);
            assert.equal(cropper.getImageData().naturalWidth, 640);
        }
    });
});

test("reports a streamed URL resolution failure once and loads the fallback", async t => {
    const { document, image$, sinks, currentCropper, error } = setup(t);
    t.after(() => sinks.dispose());
    const failure = new Error("Cannot resolve image URL");
    t.mock.method(document, "createElement").mock.mockImplementationOnce(() => {
        throw failure;
    });
    error.mock.mockImplementationOnce(() => image$.shamefullySendNext("fallback.png"));

    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    assert.equal(error.mock.callCount(), 1);
    assert.equal(error.mock.calls[0].arguments[0].detail, failure);

    await Promise.resolve();
    const cropper = currentCropper();
    assert.equal(cropper.image.getAttribute("src"), "fallback.png");
    finishLoading(cropper, 320, 240);
    assert.equal(cropper.ready, true);
    assert.equal(error.mock.callCount(), 1);
});

test("reports a malformed first streamed JPEG once and readies the fallback emitted by the error callback", async t => {
    mockBase64Decoder(t, () => {
        throw new SyntaxError();
    });
    const ready = t.mock.fn();
    const { image$, sinks, currentCropper, error } = setup(t, undefined, { checkOrientation: true, ready });
    t.after(() => sinks.dispose());
    const fallback = createCanvas(320, 240).toDataURL();
    error.mock.mockImplementationOnce(() => image$.shamefullySendNext(fallback));

    image$.shamefullySendNext("data:image/jpeg;base64,A");
    await Promise.resolve();
    assert.equal(error.mock.callCount(), 1);
    assert.equal(error.mock.calls[0].arguments[0].detail.name, "InvalidCharacterError");
    assert.equal(ready.mock.callCount(), 0);

    await Promise.resolve();
    const cropper = currentCropper();
    assert.equal(cropper.image.src, fallback);
    finishLoading(cropper, 320, 240);
    assert.equal(ready.mock.callCount(), 1);
    assert.equal(error.mock.callCount(), 1);
});

test("reports the original JPEG decoder error and readies the next streamed image", async t => {
    const failure = new RangeError("Cannot allocate JPEG buffer");
    mockBase64Decoder(t).mock.mockImplementationOnce(() => {
        throw failure;
    });
    const ready = t.mock.fn();
    const { image$, element, sinks, currentCropper, error } = setup(t, undefined, { checkOrientation: true, ready });
    t.after(sinks.dispose);

    image$.shamefullySendNext(createCanvas(4, 3).toDataURL("image/jpeg"));
    await Promise.resolve();
    assertCropperError(error, element, failure);
    assert.equal(ready.mock.callCount(), 0);

    const nextImage = createCanvas(8, 6).toDataURL("image/jpeg");
    image$.shamefullySendNext(nextImage);
    await Promise.resolve();
    assert.equal(currentCropper().image.src, nextImage);
    finishLoading(currentCropper(), 8, 6);
    assert.equal(ready.mock.callCount(), 1);
    assert.equal(error.mock.callCount(), 1);
});

test("reports a malformed JPEG once and recovers after a deferred imperative replacement", async t => {
    const initialImage = createCanvas(320, 240).toDataURL();
    const ready = t.mock.fn();
    const { window, element, sinks, currentCropper, error } = setup(t, undefined, {
        initialImage,
        checkOrientation: true,
        ready
    });
    t.after(() => sinks.dispose());
    const cropper = currentCropper();
    finishLoading(cropper, 320, 240);
    sinks.cropMove$.take(1).addListener({ next: () => cropper.replace("data:image/jpeg;base64,A") });

    element.dispatchEvent(new window.CustomEvent("cropmove", { detail: { action: "move" } }));
    assert.equal(element.src, initialImage);
    await Promise.resolve();
    assert.equal(error.mock.callCount(), 1);
    assert.equal(error.mock.calls[0].arguments[0].detail.name, "InvalidCharacterError");

    const validImage = createCanvas(640, 240).toDataURL();
    cropper.replace(validImage);
    await Promise.resolve();
    finishLoading(cropper, 640, 240);
    assert.equal(element.src, validImage);
    assert.equal(ready.mock.callCount(), 2);
    assert.equal(error.mock.callCount(), 1);
});

test("readies the fallback when a crop-triggered replacement fails", async t => {
    const readyImages = [];
    const { window, element, image$, sinks, currentCropper } = setup(t, undefined, {
        autoCrop: true,
        ready() {
            readyImages.push(element.getAttribute("src"));
        },
        error() {
            image$.shamefullySendNext("fallback.png");
        }
    });
    const cropper = currentCropper();
    sinks.crop$.take(1).addListener({ next: () => image$.shamefullySendNext("failed.png") });

    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    finishLoading(cropper, 320, 240);
    assert.deepEqual(readyImages, ["first.png"]);

    await setTimeout(0);
    assert.equal(cropper.image.getAttribute("src"), "failed.png");
    cropper.image.dispatchEvent(new window.Event("error"));
    await Promise.resolve();
    assert.equal(cropper.image.getAttribute("src"), "fallback.png");
    finishLoading(cropper, 640, 240);
    assert.deepEqual(readyImages, ["first.png", "fallback.png"]);
});

test("ignores streamed replacements after destruction and loads the latest image on remount", t => {
    const { document, element, image$, sinks, currentCropper } = setup(t, undefined, {
        initialImage: "first.png"
    });
    const firstCropper = currentCropper();
    finishLoading(firstCropper, 320, 240);
    assert.equal(firstCropper.ready, true);
    firstCropper.destroy();
    const imageAfterDestroy = firstCropper.image;

    image$.shamefullySendNext("second.png");
    assert.equal(element.getAttribute("src"), "first.png");
    assert.equal(firstCropper.image, imageAfterDestroy);
    assert.deepEqual([...document.images], [element]);
    assert.equal(document.querySelector(".cropper-container"), null);
    assert.equal(currentCropper(), firstCropper);

    const container = element.parentNode;
    unmountImage(sinks);
    const remounted = document.createElement("img");
    element.replaceWith(remounted);
    mountImage(sinks, remounted);
    const cropper = currentCropper();
    assert.notEqual(cropper, firstCropper);
    assert.equal(remounted.getAttribute("src"), "second.png");
    assert.equal(cropper.image.getAttribute("src"), "second.png");
    finishLoading(cropper, 640, 240);
    assert.equal(cropper.ready, true);
    assert.ok(container.querySelector(".cropper-container"));
    sinks.dispose();
});

test("ignores direct replacements from a stale cropper after remounting the same image element", t => {
    const { element, image$, sinks, currentCropper } = setup(t, undefined, { initialImage: "first.png" });
    t.after(sinks.dispose);
    const previous = currentCropper();
    finishLoading(previous, 320, 240);
    unmountImage(sinks);
    image$.shamefullySendNext("second.png");
    mountImage(sinks, element);
    const current = currentCropper();
    assert.notEqual(current, previous);

    assert.equal(previous.replace("stale.png"), previous);
    assert.equal(element.getAttribute("src"), "second.png");
    assert.equal(current.image.getAttribute("src"), "second.png");
    finishLoading(current, 640, 240);
    assert.equal(current.getImageData().naturalWidth, 640);
});

test("discards an error-triggered replacement queued before destruction", async t => {
    const { window, document, element, image$, currentCropper } = setup(t, undefined, {
        initialImage: "first.png",
        error() {
            image$.shamefullySendNext("fallback.png");
        }
    });
    const cropper = currentCropper();
    cropper.image.dispatchEvent(new window.Event("error"));
    cropper.destroy();
    const srcAfterDestroy = element.getAttribute("src");

    await Promise.resolve();
    assert.equal(element.getAttribute("src"), srcAfterDestroy);
    assert.equal(cropper.image, null);
    assert.deepEqual([...document.images], [element]);
});

test("readies the imperative fallback when a crop-triggered replacement fails", async t => {
    let replacement;
    const readyImages = [];
    const { window, element, image$, sinks, currentCropper } = setup(t, undefined, {
        autoCrop: true,
        ready() {
            readyImages.push(element.getAttribute("src"));
        },
        error() {
            replacement = currentCropper().replace("fallback.png", false);
        }
    });
    const cropper = currentCropper();
    sinks.crop$.take(1).addListener({ next: () => image$.shamefullySendNext("failed.png") });

    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    finishLoading(cropper, 320, 240);
    assert.deepEqual(readyImages, ["first.png"]);

    await setTimeout(0);
    assert.equal(cropper.image.getAttribute("src"), "failed.png");
    const failedClone = cropper.image;
    failedClone.dispatchEvent(new window.Event("error"));
    assert.equal(replacement, cropper);
    assert.equal(element.getAttribute("src"), "failed.png");
    assert.equal(failedClone.isConnected, false);
    await Promise.resolve();
    assert.equal(cropper.image.getAttribute("src"), "fallback.png");
    finishLoading(cropper, 640, 240);
    assert.deepEqual(readyImages, ["first.png", "fallback.png"]);
});

test("reloads the latest fallback across entry points when no clone remains", async t => {
    const { window, element, image$, currentCropper, error } = setup(t, undefined, {
        initialImage: "failed.png"
    });
    const cropper = currentCropper();
    const failedClone = cropper.image;
    error.mock.mockImplementation(() => {
        image$.shamefullySendNext("streamed.png");
        cropper.replace("same-size.png", true);
    });

    failedClone.dispatchEvent(new window.Event("error"));
    assert.equal(failedClone.getAttribute("src"), "failed.png");
    await Promise.resolve();

    assert.equal(element.getAttribute("src"), "same-size.png");
    assert.notEqual(cropper.image, failedClone);
    assert.equal(failedClone.isConnected, false);
    finishLoading(cropper, 320, 240);
    assert.equal(cropper.ready, true);
});

test("discards a crop-triggered replacement after the exposed cropper is destroyed", async t => {
    const { element, image$, sinks, currentCropper } = setup(t, undefined, { autoCrop: true });
    const cropper = currentCropper();
    sinks.crop$.take(1).addListener({ next: () => image$.shamefullySendNext("second.png") });

    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    finishLoading(cropper, 320, 240);
    const replace = t.mock.method(cropper, "replace");
    cropper.destroy();
    const srcAfterDestroy = element.getAttribute("src");

    await setTimeout(0);
    assert.equal(replace.mock.callCount(), 0);
    image$.shamefullySendNext("third.png");
    assert.equal(replace.mock.callCount(), 0);
    assert.equal(element.getAttribute("src"), srcAfterDestroy);
    assert.equal(cropper.ready, false);
});

test("discards a streamed replacement when disposed before it runs", async t => {
    const { element, image$, sinks, currentCropper } = setup(t, undefined, { initialImage: "first.png" });
    const cropper = currentCropper();
    finishLoading(cropper, 320, 240);
    const replace = t.mock.method(cropper, "replace");

    image$.shamefullySendNext("second.png");
    assert.equal(element.getAttribute("src"), "first.png");
    sinks.dispose();
    const srcAfterDispose = element.getAttribute("src");
    await Promise.resolve();

    assert.equal(replace.mock.callCount(), 0);
    assert.equal(element.getAttribute("src"), srcAfterDispose);
    assert.equal(element.cropper, undefined);
});

test("discards a deferred imperative replacement when the exposed cropper is destroyed", async t => {
    const { element, image$, sinks, currentCropper } = setup(t, undefined, { autoCrop: true });
    const cropper = currentCropper();
    sinks.crop$.take(1).addListener({ next: () => cropper.replace("second.png") });

    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    finishLoading(cropper, 320, 240);
    assert.equal(element.getAttribute("src"), "first.png");
    cropper.destroy();
    const srcAfterDestroy = element.getAttribute("src");

    await Promise.resolve();
    assert.equal(element.getAttribute("src"), srcAfterDestroy);
    assert.equal(element.cropper, undefined);
});

test("carries a deferred image to a remount without replacing the old image", async t => {
    const { document, element, image$, sinks, currentCropper } = setup(t, undefined, {
        initialImage: "first.png"
    });
    const firstCropper = currentCropper();
    finishLoading(firstCropper, 320, 240);
    const replaceOldImage = t.mock.method(firstCropper, "replace");
    image$.shamefullySendNext("second.png");

    const container = element.parentNode;
    element.remove();
    unmountImage(sinks);
    const remounted = document.createElement("img");
    container.append(remounted);
    mountImage(sinks, remounted);
    const cropper = currentCropper();
    assert.notEqual(cropper, firstCropper);
    assert.equal(remounted.getAttribute("src"), "second.png");
    finishLoading(cropper, 640, 240);

    await setTimeout(0);
    assert.equal(replaceOldImage.mock.callCount(), 0);
    assert.equal(cropper.getImageData().naturalWidth, 640);
});

test("removes pending sizing images when the cropper is remounted", async t => {
    const { window, document, element, image$, sinks, currentCropper, error } = setup(t);
    const container = element.parentNode;
    const firstCropper = currentCropper();
    const oldReady = t.mock.fn();
    element.addEventListener("ready", oldReady);
    image$.shamefullySendNext("first.png");
    await Promise.resolve();

    const clone = firstCropper.image;
    clone.dispatchEvent(new window.Event("load"));
    const sizingImage = firstCropper.sizingImage;
    assert.equal(clone.parentNode, container);
    assert.equal(sizingImage.parentNode, document.body);

    element.remove();
    unmountImage(sinks);
    assert.equal(clone.isConnected, false);
    assert.equal(sizingImage.isConnected, false);
    sizingImage.dispatchEvent(new window.Event("load"));
    sizingImage.dispatchEvent(new window.Event("error"));
    assert.equal(oldReady.mock.callCount(), 0);
    assert.equal(error.mock.callCount(), 0);

    const remounted = document.createElement("img");
    container.append(remounted);
    mountImage(sinks, remounted);
    const cropper = currentCropper();
    assert.notEqual(cropper, firstCropper);
    assert.equal(remounted.getAttribute("src"), "first.png");
    finishLoading(cropper, 320, 240);
    assert.equal(cropper.ready, true);
});

async function loadSizedImage(window, element, image$, cropper) {
    Object.defineProperties(element.parentNode, {
        offsetWidth: { value: 320 },
        offsetHeight: { value: 240 }
    });
    image$.shamefullySendNext("image.png");
    await Promise.resolve();
    finishLoading(cropper, 320, 240);
    assert.equal(cropper.ready, true);
}

test("forwards crop details without disabled transforms and zoomTo details without an original event", async t => {
    const { window, element, image$, sinks, currentCropper } = setup(t, undefined, {
        rotatable: false,
        scalable: false
    });
    const cropper = currentCropper();
    const cropEvents = [];
    const zoomEvents = [];
    const domCrop = t.mock.fn();
    const domZoom = t.mock.fn();
    element.addEventListener("crop", domCrop);
    element.addEventListener("zoom", domZoom);
    sinks.crop$.addListener({ next: event => cropEvents.push(event) });
    sinks.zoom$.addListener({ next: event => zoomEvents.push(event) });
    await loadSizedImage(window, element, image$, cropper);

    cropper.crop().setData({ x: 20, y: 30, width: 80, height: 60 });
    const cropEvent = cropEvents.at(-1);
    assert.strictEqual(cropEvent, domCrop.mock.calls.at(-1).arguments[0]);
    assert.deepEqual(cropEvent.detail, { x: 20, y: 30, width: 80, height: 60 });

    cropper.zoomTo(1.5);
    assert.equal(zoomEvents.length, 1);
    const [zoomEvent] = zoomEvents;
    assert.strictEqual(zoomEvent, domZoom.mock.calls[0].arguments[0]);
    assert.deepEqual(zoomEvent.detail, { oldRatio: 1, ratio: 1.5, originalEvent: undefined });
});

test("finishes zooming the active crop before loading a replacement requested by zoom$", async t => {
    const { window, element, image$, sinks, currentCropper } = setup(t);
    t.after(sinks.dispose);
    const cropper = currentCropper();
    await loadSizedImage(window, element, image$, cropper);
    cropper.crop();

    const crops = [];
    sinks.crop$.addListener({ next: ({ detail }) => crops.push(detail) });
    sinks.zoom$.take(1).addListener({ next: () => image$.shamefullySendNext("second.png") });
    cropper.zoomTo(1.5);

    assert.equal(crops.length, 1);
    assert.ok(crops[0].width > 0 && crops[0].height > 0);
    assert.equal(element.getAttribute("src"), "image.png");
    assert.equal(cropper.ready, true);

    await setTimeout(0);
    assert.equal(cropper.image.getAttribute("src"), "second.png");
    assert.equal(cropper.ready, false);
    assert.equal(crops.length, 1);
    finishLoading(cropper, 640, 240);
    assert.equal(cropper.ready, true);
    assert.equal(cropper.getImageData().naturalWidth, 640);
});

test("keeps an imperative replacement ahead of an image queued during zoom", async t => {
    const { window, element, image$, sinks, currentCropper } = setup(t);
    t.after(sinks.dispose);
    const cropper = currentCropper();
    await loadSizedImage(window, element, image$, cropper);
    cropper.crop();

    sinks.zoom$.take(1).addListener({ next: () => image$.shamefullySendNext("queued.png") });
    cropper.zoomTo(1.5);
    assert.equal(cropper.image.getAttribute("src"), "image.png");

    assert.equal(cropper.replace("imperative.png"), cropper);
    assert.equal(cropper.image.getAttribute("src"), "imperative.png");
    await Promise.resolve();
    assert.equal(cropper.image.getAttribute("src"), "imperative.png");
    finishLoading(cropper, 640, 240);
    assert.equal(cropper.ready, true);

    image$.shamefullySendNext("subsequent.png");
    await Promise.resolve();
    assert.equal(cropper.image.getAttribute("src"), "subsequent.png");
});

test("keeps an imperative replacement ahead of an image queued during a load error", async t => {
    const { window, element, image$, sinks, currentCropper } = setup(t, undefined, {
        initialImage: "failed.png",
        error() {
            image$.shamefullySendNext("fallback.png");
        }
    });
    t.after(sinks.dispose);
    const cropper = currentCropper();
    cropper.image.dispatchEvent(new window.Event("error"));

    assert.equal(cropper.replace("imperative.png"), cropper);
    assert.equal(element.getAttribute("src"), "failed.png");
    await Promise.resolve();
    assert.equal(cropper.image.getAttribute("src"), "imperative.png");
    finishLoading(cropper, 320, 240);
    assert.equal(cropper.ready, true);

    image$.shamefullySendNext("subsequent.png");
    await Promise.resolve();
    assert.equal(cropper.image.getAttribute("src"), "subsequent.png");
});

test("allows zoom$ listeners to cancel zoom synchronously while requesting a replacement", async t => {
    const { window, element, image$, sinks, currentCropper } = setup(t);
    t.after(sinks.dispose);
    const cropper = currentCropper();
    await loadSizedImage(window, element, image$, cropper);
    cropper.crop();

    const onCrop = t.mock.fn();
    sinks.crop$.addListener({ next: onCrop });
    sinks.zoom$.take(1).addListener({
        next(event) {
            image$.shamefullySendNext("second.png");
            event.preventDefault();
        }
    });
    cropper.zoomTo(1.5);

    assert.equal(onCrop.mock.callCount(), 0);
    assert.equal(cropper.getCanvasData().width, 320);
    await setTimeout(0);
    assert.equal(cropper.image.getAttribute("src"), "second.png");
});

test("a crop recreated synchronously by a crop$ listener during clear stays visible and draggable", async t => {
    const { window, document, element, image$, sinks, currentCropper } = setup(t, undefined, { autoCrop: true });
    t.after(sinks.dispose);
    const cropper = currentCropper();
    await loadSizedImage(window, element, image$, cropper);
    const initial = cropper.getCropBoxData();
    sinks.crop$.addListener({
        next(event) {
            if (event.detail.width === 0) cropper.crop();
        }
    });

    assert.equal(cropper.clear(), cropper);
    assert.deepEqual(cropper.getCropBoxData(), initial);
    assert.equal(cropper.cropBox.classList.contains("cropper-hidden"), false);
    assert.equal(cropper.dragBox.classList.contains("cropper-modal"), true);
    const { left, top, width, height } = initial;
    const { style } = cropper.cropBox;
    assert.equal(style.width, `${width}px`);
    assert.equal(style.height, `${height}px`);
    assert.equal(style.transform, `translateX(${left}px) translateY(${top}px)`);

    const pointer = touchPointer(window);
    pointer(cropper.face, "pointerdown", 1, 50);
    pointer(document, "pointermove", 1, 60);
    pointer(document, "pointerup", 1, 60);
    assert.deepEqual(cropper.getCropBoxData(), { ...initial, left: left + 10 });
});

test("exports only a positive crop and rejects saves before selection and after clear", async t => {
    const export$ = Stream.never();
    const { window, element, image$, sinks, currentCropper } = setup(t, export$);
    const cropper = currentCropper();
    await loadSizedImage(window, element, image$, cropper);

    const drawImage = t.mock.fn();
    t.mock.method(window.HTMLCanvasElement.prototype, "getContext", () => ({ drawImage }));
    const blob = new Blob(["crop"], { type: "image/png" });
    const toBlob = t.mock.method(window.HTMLCanvasElement.prototype, "toBlob", function (callback, type) {
        assert.equal(type, "image/png");
        assert.equal(this.width, 80);
        assert.equal(this.height, 60);
        callback(blob);
    });
    const results = [];
    sinks.exportResult$.addListener({ next: result => results.push(result) });

    export$.shamefullySendNext(null);
    cropper.crop().setCropBoxData({ left: 20, top: 30, width: 0, height: 60 });
    export$.shamefullySendNext(null);
    await setImmediate();
    cropper.setCropBoxData({ width: 80, height: 0 });
    export$.shamefullySendNext(null);
    await setImmediate();
    assert.equal(drawImage.mock.callCount(), 0);

    cropper.setCropBoxData({ width: 80, height: 60 });
    export$.shamefullySendNext(null);
    cropper.clear();
    assert.equal(cropper.cropBox.classList.contains("cropper-hidden"), true);
    assert.equal(cropper.dragBox.classList.contains("cropper-modal"), false);
    export$.shamefullySendNext(null);
    await setImmediate();

    assert.deepEqual(results, [
        { ok: false, reason: "no-crop" },
        { ok: false, reason: "no-crop" },
        { ok: false, reason: "no-crop" },
        { ok: true, blob },
        { ok: false, reason: "no-crop" }
    ]);
    assert.equal(toBlob.mock.callCount(), 1);
    assert.equal(drawImage.mock.callCount(), 1);
    assert.deepEqual(drawImage.mock.calls[0].arguments.slice(1), [20, 30, 80, 60, 0, 0, 80, 60]);
});

for (const replace of [false, true]) {
    test(`publishes and exports the latest queued ratio on the first crop of ${replace ? "an image replacement" : "an initial load"}`, async t => {
        const { window, document, CropperComponent } = setupDOM(t);
        const element = document.querySelector("#cropper-image");
        Object.defineProperties(element.parentNode, {
            offsetWidth: { value: 320 },
            offsetHeight: { value: 240 }
        });
        const image$ = Stream.never();
        const aspectRatio$ = Stream.never();
        const export$ = Stream.never();
        const ready = t.mock.fn();
        const sinks = CropperComponent({
            DOM: {},
            image$: image$.startWith("first.png"),
            aspectRatio$,
            export$,
            props$: Stream.of({ autoCrop: true, aspectRatio: 1, ready })
        });
        t.after(() => sinks.dispose());
        let cropper;
        sinks.cropper$.addListener({ next: value => (cropper = value) });
        mountImage(sinks, element);
        const loadImage = () => {
            finishLoading(cropper, 320, 240);
        };

        assert.equal(cropper.image.getAttribute("src"), "first.png");
        if (replace) loadImage();

        const canvas = window.HTMLCanvasElement.prototype;
        const noop = () => {};
        t.mock.method(canvas, "getContext", () => ({
            drawImage: noop,
            fillRect: noop,
            save: noop,
            translate: noop,
            rotate: noop,
            scale: noop,
            restore: noop
        }));
        const blob = new Blob(["crop"], { type: "image/png" });
        const dimensions = [];
        t.mock.method(canvas, "toBlob", function (callback, type) {
            assert.equal(type, "image/png");
            dimensions.push([this.width, this.height]);
            callback(blob);
        });
        const results = [];
        sinks.exportResult$.addListener({ next: result => results.push(result) });
        const crops = [];
        sinks.crop$.addListener({
            next: ({ detail }) => {
                crops.push(detail);
                if (crops.length === 1) export$.shamefullySendNext(null);
            }
        });

        if (replace) image$.shamefullySendNext("replacement.png");
        await Promise.resolve();
        aspectRatio$.shamefullySendNext(4 / 3);
        aspectRatio$.shamefullySendNext(16 / 9);
        assert.deepEqual(crops, []);

        const renderCropBox = t.mock.method(cropper, "renderCropBox");
        const preview = t.mock.method(cropper, "preview");
        loadImage();
        assert.equal(renderCropBox.mock.callCount(), 1);
        assert.equal(preview.mock.callCount(), 1);
        assert.equal(crops.length, 1);
        const [{ width, height }] = crops;
        assert.ok(Math.abs(width / height - 16 / 9) < 0.001);
        assert.deepEqual(dimensions, [[Math.floor(width), Math.floor(height)]]);
        const readyCall = ready.mock.calls.at(-1);
        assert.equal(ready.mock.callCount(), replace ? 2 : 1);
        assert.equal(readyCall.this, element);
        assert.equal(readyCall.arguments[0].type, "ready");
        await setImmediate();
        assert.deepEqual(results, [{ ok: true, blob }]);
    });
}

for (const queuedRatio of [false, true]) {
    test(`suppresses ready when the first crop disposes the component${queuedRatio ? " during queued ratio application" : ""}`, t => {
        const ready = t.mock.fn();
        const aspectRatio$ = Stream.never();
        const { element, sinks, currentCropper } = setup(t, undefined, {
            initialImage: "first.png",
            autoCrop: true,
            aspectRatio: 1,
            aspectRatio$,
            ready
        });
        const onCrop = t.mock.fn(() => sinks.dispose());
        sinks.crop$.addListener({ next: onCrop });
        const cropper = currentCropper();
        if (queuedRatio) aspectRatio$.shamefullySendNext(16 / 9);

        finishLoading(cropper, 320, 240);

        assert.equal(onCrop.mock.callCount(), 1);
        assert.equal(element.cropper, undefined);
        assert.equal(ready.mock.callCount(), 0);
    });
}

function setupRatioSelection(t) {
    const { document, CropperComponent } = setupDOM(t);
    const element = document.querySelector("#cropper-image");
    const image$ = Stream.never();
    const aspectRatio$ = Stream.never();
    const sinks = CropperComponent({
        DOM: {},
        image$,
        props$: Stream.of({ aspectRatio: 1 }),
        aspectRatio$
    });
    const { cropper$, crop$, dispose } = sinks;
    let cropper;
    cropper$.addListener({ next: value => (cropper = value) });
    mountImage(sinks, element);
    const selectRatio = ratio => aspectRatio$.shamefullySendNext(ratio);
    const loadImage = () => {
        finishLoading(cropper, 320, 240);
        assert.equal(cropper.ready, true);
    };

    const ratio = () => {
        const { width, height } = cropper.getCropBoxData();
        return width / height;
    };

    return {
        document,
        element,
        image$,
        aspectRatio$,
        sinks,
        dispose,
        crop$,
        currentCropper: () => cropper,
        selectRatio,
        loadImage,
        ratio
    };
}

test("keeps a new aspect ratio through movement and release of a dragStart face drag", async t => {
    const aspectRatio$ = Stream.never();
    const export$ = Stream.never();
    const { window, document, element, sinks, currentCropper } = setup(t, export$, {
        initialImage: "first.png",
        autoCrop: true,
        aspectRatio: 1,
        cropBoxMoveMode: "dragStart",
        aspectRatio$
    });
    t.after(sinks.dispose);
    Object.defineProperties(element.parentNode, {
        offsetWidth: { value: 320 },
        offsetHeight: { value: 240 }
    });
    const cropper = currentCropper();
    finishLoading(cropper, 320, 240);
    const pointer = (target, type, clientX) =>
        target.dispatchEvent(new window.PointerEvent(type, { bubbles: true, clientX, clientY: 100, pointerId: 1 }));
    const ratios = [];
    sinks.crop$.addListener({ next: ({ detail }) => ratios.push(detail.width / detail.height) });

    pointer(cropper.face, "pointerdown", 100);
    pointer(document, "pointermove", 105);
    aspectRatio$.shamefullySendNext(2);
    const box = cropper.getCropBoxData();
    assert.equal(box.width / box.height, 2);
    pointer(document, "pointermove", 110);
    const moved = { ...box, left: box.left + 5 };
    assert.deepEqual(cropper.getCropBoxData(), moved);
    pointer(document, "pointerup", 110);
    assert.deepEqual(cropper.getCropBoxData(), moved);
    assert.deepEqual(ratios, [1, 2, 2]);

    const canvas = window.HTMLCanvasElement.prototype;
    t.mock.method(canvas, "getContext", () => ({ drawImage() {} }));
    t.mock.method(canvas, "toBlob", function (callback, type) {
        callback(new Blob([createCanvas(this.width, this.height).toBuffer(type)], { type }));
    });
    const result = new Promise(next => sinks.exportResult$.take(1).addListener({ next }));
    export$.shamefullySendNext(null);
    const { blob } = await result;
    const png = await loadImage(Buffer.from(await blob.arrayBuffer()));
    assert.equal(png.width / png.height, 2);
});

test("delivers each crop with matching live geometry before applying a ratio selected by a listener", async t => {
    const { image$, crop$, currentCropper, selectRatio, loadImage, dispose } = setupRatioSelection(t);
    t.after(dispose);
    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    loadImage();

    const crops = [];
    crop$.addListener({
        next: ({ detail: { width, height } }) => {
            if (width / height === 2) selectRatio(3);
        }
    });
    crop$.addListener({
        next: ({ detail }) => crops.push({ detail, live: currentCropper().getData() })
    });

    selectRatio(2);

    assert.deepEqual(
        crops.map(({ detail }) => detail.width / detail.height),
        [2, 3]
    );
    crops.forEach(({ detail, live }) => assert.deepEqual(live, detail));
});

test("applies the latest disabled ratio on enable and resumes crop notifications on the same image", async t => {
    const { element, image$, crop$, currentCropper, selectRatio, loadImage, ratio, dispose } = setupRatioSelection(t);
    t.after(dispose);
    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    loadImage();
    const cropper = currentCropper();
    const crops = [];
    crop$.addListener({ next: ({ detail: { width, height } }) => crops.push(width / height) });

    cropper.disable();
    selectRatio(4 / 3);
    selectRatio(16 / 9);
    assert.deepEqual(crops, []);
    assert.equal(cropper.options.aspectRatio, 1);

    assert.equal(cropper.enable(), cropper);
    assert.equal(crops.length, 1);
    assert.ok(Math.abs(crops[0] - 16 / 9) < 0.001);
    assert.ok(Math.abs(ratio() - 16 / 9) < 0.001);

    selectRatio(1);
    assert.deepEqual(crops.slice(1), [1]);
    assert.equal(ratio(), 1);
    assert.equal(element.getAttribute("src"), "first.png");
    assert.equal(currentCropper(), cropper);
});

test("carries the ratio selected while disabled over to the first crop of the replacement", async t => {
    const { element, image$, crop$, currentCropper, selectRatio, loadImage, ratio, dispose } = setupRatioSelection(t);
    t.after(dispose);
    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    loadImage();
    assert.equal(ratio(), 1);

    const cropper = currentCropper();
    const setAspectRatio = t.mock.method(cropper, "setAspectRatio");
    cropper.disable();
    selectRatio(4 / 3);
    selectRatio(16 / 9);
    assert.equal(setAspectRatio.mock.callCount(), 0);
    cropper.enable();

    const crops = [];
    crop$.addListener({ next: ({ detail: { width, height } }) => crops.push(width / height) });
    image$.shamefullySendNext("second.png");
    await Promise.resolve();
    loadImage();
    assert.equal(element.getAttribute("src"), "second.png");
    assert.equal(currentCropper(), cropper);
    assert.equal(crops.length, 1);
    assert.ok(Math.abs(crops[0] - 16 / 9) < 0.001);
    assert.ok(Math.abs(ratio() - 16 / 9) < 0.001);
});

test("preserves the crop for repeated presets and carries changes over to replacements and remounts", async t => {
    const {
        document,
        element,
        image$,
        aspectRatio$,
        sinks,
        dispose,
        crop$,
        currentCropper,
        selectRatio,
        loadImage,
        ratio
    } = setupRatioSelection(t);
    const onCrop = t.mock.fn();
    crop$.addListener({ next: onCrop });
    Object.defineProperties(element.parentNode, {
        offsetWidth: { value: 320 },
        offsetHeight: { value: 240 }
    });
    const cropper = currentCropper();
    const setAspectRatio = t.mock.method(cropper, "setAspectRatio");
    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    loadImage();
    assert.equal(ratio(), 1);
    const assertPreservesCrop = update => {
        const box = cropper.getCropBoxData();
        const cropCount = onCrop.mock.callCount();
        update();
        assert.deepEqual(cropper.getCropBoxData(), box);
        assert.equal(onCrop.mock.callCount(), cropCount);
    };
    cropper.setCropBoxData({ left: 20, top: 30, width: 80, height: 80 });
    assertPreservesCrop(() => [1, 1].forEach(selectRatio));
    const cropCount = onCrop.mock.callCount();
    selectRatio(16 / 9);
    assert.ok(Math.abs(ratio() - 16 / 9) < 0.001);
    assert.equal(onCrop.mock.callCount(), cropCount + 1);

    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    assert.equal(cropper.ready, true);
    assert.ok(Math.abs(ratio() - 16 / 9) < 0.001);

    image$.shamefullySendNext("second.png");
    await Promise.resolve();
    loadImage();
    assert.ok(Math.abs(ratio() - 16 / 9) < 0.001);
    assert.equal(setAspectRatio.mock.callCount(), 1);

    image$.shamefullySendNext("superseded.png");
    await Promise.resolve();
    selectRatio(1);
    image$.shamefullySendNext("latest.png");
    await Promise.resolve();
    selectRatio(NaN);
    assert.equal(setAspectRatio.mock.callCount(), 1);
    loadImage();
    assert.equal(element.getAttribute("src"), "latest.png");
    assert.deepEqual(
        setAspectRatio.mock.calls.map(call => call.arguments),
        [[16 / 9]]
    );
    assert.ok(Number.isNaN(cropper.options.aspectRatio));
    cropper.setCropBoxData({ width: 120, height: 60 });
    assert.equal(ratio(), 2);
    assertPreservesCrop(() => [NaN, 0, -1].forEach(selectRatio));
    cropper.disable();
    selectRatio(1);
    selectRatio(NaN);
    assertPreservesCrop(() => cropper.enable());
    assert.equal(setAspectRatio.mock.callCount(), 1);
    aspectRatio$.shamefullySendComplete();

    const container = element.parentNode;
    element.remove();
    unmountImage(sinks);
    const remounted = document.createElement("img");
    container.append(remounted);
    mountImage(sinks, remounted);
    assert.equal(remounted.getAttribute("src"), "latest.png");
    const beforeRemountCrop = onCrop.mock.callCount();
    loadImage();
    assert.ok(Number.isNaN(currentCropper().options.aspectRatio));
    assert.equal(onCrop.mock.callCount(), beforeRemountCrop + 1);

    dispose();
});

for (const input of ["image$", "props$"]) {
    test(`aspect ratio selections survive a restart after an error from ${input}`, async t => {
        const { document, CropperComponent } = setupDOM(t);
        const inputs = { image$: Stream.never(), props$: Stream.never() };
        const stop = t.mock.fn();
        const aspectRatio$ = Stream.create({ start() {}, stop });
        const sinks = CropperComponent({ DOM: {}, ...inputs, aspectRatio$ });
        const onError = t.mock.fn();
        const mount = url => {
            const element = document.createElement("img");
            document.body.append(element);
            sinks.cropper$.addListener({ error: onError });
            inputs.props$.shamefullySendNext({ aspectRatio: 2 });
            inputs.image$.shamefullySendNext(url);
            mountImage(sinks, element);
            finishLoading(element.cropper, 320, 240);
            return element.cropper;
        };

        const first = mount("first.png");
        aspectRatio$.shamefullySendNext(3);
        assert.equal(first.options.aspectRatio, 3);
        inputs[input].shamefullySendError(new Error("Input failed"));
        await setTimeout(0);
        assert.equal(onError.mock.callCount(), 1);

        const second = mount("second.png");
        assert.equal(second.options.aspectRatio, 3);
        aspectRatio$.shamefullySendNext(4);
        assert.equal(second.options.aspectRatio, 4);
        assert.equal(first.options.aspectRatio, 3);

        inputs[input].shamefullySendError(new Error("Input failed again"));
        await setTimeout(0);
        aspectRatio$.shamefullySendNext(5);
        assert.equal(second.options.aspectRatio, 4);
        const third = mount("third.png");
        assert.equal(third.options.aspectRatio, 5);
        assert.equal(stop.mock.callCount(), 0);

        sinks.dispose();
        await setTimeout(0);
        assert.equal(stop.mock.callCount(), 1);
    });

    test(`disposing after an error from ${input} destroys the ready cropper once`, async t => {
        const { document, CropperComponent } = setupDOM(t);
        const element = document.querySelector("#cropper-image");
        const image$ = Stream.never();
        const props$ = Stream.never();
        const inputs = { image$, props$ };
        const sinks = CropperComponent({ DOM: {}, ...inputs });
        const onError = t.mock.fn();
        sinks.cropper$.addListener({ error: onError });

        props$.shamefullySendNext({});
        image$.shamefullySendNext("first.png");
        mountImage(sinks, element);
        const cropper = element.cropper;
        finishLoading(cropper, 320, 240);
        assert.equal(cropper.ready, true);
        const ui = cropper.cropper;
        assert.equal(ui.isConnected, true);
        const destroy = t.mock.method(cropper, "destroy");

        const error = new Error("Input failed");
        inputs[input].shamefullySendError(error);
        assert.equal(onError.mock.callCount(), 1);
        assert.equal(onError.mock.calls[0].arguments[0], error);
        await setImmediate();

        sinks.dispose();
        assert.equal(destroy.mock.callCount(), 1);
        assert.equal(ui.isConnected, false);
        assert.equal(element.cropper, undefined);
        assert.equal(element.isConnected, true);
        sinks.dispose();
        assert.equal(destroy.mock.callCount(), 1);
    });
}

test("disposing during image load drops pending and subsequent aspect ratios", t => {
    const { window, document, CropperComponent } = setupDOM(t);
    const element = document.querySelector("#cropper-image");
    const aspectRatio$ = Stream.never();
    const sinks = CropperComponent({
        DOM: {},
        image$: Stream.of("first.png"),
        props$: Stream.of({ aspectRatio: 1, data: { x: 20, y: 30, width: 100, height: 100 } }),
        aspectRatio$
    });
    let cropper;
    sinks.cropper$.addListener({ next: value => (cropper = value) });
    mountImage(sinks, element);
    const setAspectRatio = t.mock.method(cropper, "setAspectRatio");

    const clone = cropper.image;
    clone.dispatchEvent(new window.Event("load"));
    const sizingImage = cropper.sizingImage;
    aspectRatio$.shamefullySendNext(16 / 9);
    sinks.dispose();
    sizingImage.dispatchEvent(new window.Event("load"));
    aspectRatio$.shamefullySendNext(2);

    assert.equal(clone.isConnected, false);
    assert.equal(sizingImage.isConnected, false);
    assert.equal(cropper.ready, false);
    assert.equal(setAspectRatio.mock.callCount(), 0);
});

function observeOriginalLoads(t, window) {
    const originals = [];
    const { set } = Object.getOwnPropertyDescriptor(window.HTMLImageElement.prototype, "src");
    t.mock.setter(window.HTMLImageElement.prototype, "src", function (url) {
        if (!this.isConnected && this.onload && this.onerror) originals.push(this);
        set.call(this, url);
    });
    return (type, index = -1) => {
        const original = originals.at(index);
        const src = original.src;
        original.dispatchEvent(new window.Event(type));
        return src;
    };
}

test("requests EXIF metadata only when orientation checking and an image transform are enabled", async t => {
    const { window, document, CropperComponent } = setupDOM(t);
    const finishOriginalLoad = observeOriginalLoads(t, window);
    const fetch = t.mock.method(globalThis, "fetch", () => new Promise(() => {}));
    const initial = "https://example.test/initial.jpg";
    const replacement = "https://example.test/replacement.jpg";

    for (const [props, requestsMetadata] of [
        [{}, false],
        [{ checkOrientation: undefined }, false],
        [{ checkOrientation: false }, false],
        [{ checkOrientation: true }, true],
        [{ checkOrientation: true, rotatable: false, scalable: true }, true],
        [{ checkOrientation: true, rotatable: true, scalable: false }, true],
        [{ checkOrientation: true, rotatable: false, scalable: false }, false]
    ]) {
        fetch.mock.resetCalls();
        const element = document.createElement("img");
        element.src = initial;
        document.body.append(element);
        const image$ = Stream.never();
        const sinks = CropperComponent({
            DOM: {},
            image$,
            props$: Stream.of(props)
        });
        let cropper;
        sinks.cropper$.addListener({
            next: value => {
                cropper = value;
            }
        });
        mountImage(sinks, element);
        assert.equal(fetch.mock.callCount(), 0);
        if (requestsMetadata) finishOriginalLoad("load");
        else finishLoading(cropper, 240, 240);
        assert.equal(fetch.mock.callCount(), requestsMetadata ? 1 : 0);
        image$.shamefullySendNext(replacement);
        await Promise.resolve();
        if (requestsMetadata) finishOriginalLoad("load");
        image$.shamefullySendNext(replacement);
        await Promise.resolve();

        assert.deepEqual(
            fetch.mock.calls.map(call => call.arguments[0]),
            requestsMetadata ? [initial, replacement] : []
        );
        if (!requestsMetadata) {
            assert.equal(new URL(cropper.image.src).pathname, "/replacement.jpg");
            finishLoading(cropper, 320, 240);
            assert.equal(cropper.getImageData().naturalWidth, 320);
        }
        cropper.destroy();
    }
});

function mockBase64Decoder(
    t,
    decode = Uint8Array.fromBase64 ?? (payload => Uint8Array.from(Buffer.from(payload, "base64")))
) {
    const original = Object.getOwnPropertyDescriptor(Uint8Array, "fromBase64");
    t.after(() => {
        if (original) Object.defineProperty(Uint8Array, "fromBase64", original);
        else delete Uint8Array.fromBase64;
    });
    Uint8Array.fromBase64 = t.mock.fn(decode);
    return Uint8Array.fromBase64;
}

function mockBase64Encoder(t) {
    const original = Object.getOwnPropertyDescriptor(Uint8Array.prototype, "toBase64");
    t.after(() => {
        if (original) Object.defineProperty(Uint8Array.prototype, "toBase64", original);
        else delete Uint8Array.prototype.toBase64;
    });
    Uint8Array.prototype.toBase64 = t.mock.fn(
        Uint8Array.prototype.toBase64 ??
            function () {
                return Buffer.from(this).toString("base64");
            }
    );
    return Uint8Array.prototype.toBase64;
}

for (const padding of ["=", "=="]) {
    test(`matches native and fallback inline JPEG corrections on mount and replacement with ${padding} padding`, t => {
        const jpeg = createCanvas(4, 3).toBuffer("image/jpeg");
        const exif = exifSegment(7);
        const length = 4 + ((6 - padding.length - ((jpeg.length + exif.length + 4) % 3)) % 3);
        const comment = Buffer.alloc(length);
        comment.set([0xff, 0xfe, 0, length - 2]);
        const payload = Buffer.concat([jpeg.subarray(0, 2), exif, comment, jpeg.subarray(2)]).toString("base64");
        assert.equal(payload.match(/=+$/)[0], padding);
        const initialImage = "data:image/jpeg;base64," + payload;
        const decode = mockBase64Decoder(t);
        const encode = mockBase64Encoder(t);
        const btoa = t.mock.method(globalThis, "btoa");
        const atob = t.mock.method(globalThis, "atob");
        const { currentCropper, sinks } = setup(t, undefined, { initialImage, checkOrientation: true });
        t.after(sinks.dispose);
        const cropper = currentCropper();
        const { imageData, url } = cropper;
        assert.deepEqual(imageData, { rotate: 90, scaleX: -1, scaleY: 1 });
        assert.notEqual(url, initialImage);
        assert.equal(encode.mock.callCount(), 1);
        const read = t.mock.method(cropper, "read");
        cropper.replace(initialImage);
        assert.equal(atob.mock.callCount(), 0);
        assert.equal(decode.mock.callCount(), 2);
        assert.equal(read.mock.calls[0].arguments[0], decode.mock.calls[1].result.buffer);

        assert.equal(encode.mock.callCount(), 2);
        assert.equal(btoa.mock.callCount(), 0);
        assert.deepEqual(cropper.imageData, imageData);
        assert.equal(cropper.url, url);

        Uint8Array.prototype.toBase64 = undefined;
        cropper.replace(initialImage);
        assert.equal(btoa.mock.callCount(), 1);
        assert.deepEqual(cropper.imageData, imageData);
        assert.equal(cropper.url, url);

        Uint8Array.fromBase64 = undefined;
        cropper.replace(initialImage);
        assert.equal(atob.mock.callCount(), 1);
        assert.deepEqual(cropper.imageData, imageData);
        assert.equal(cropper.url, url);
    });
}

test("matches Cropper for an embedded APP1 marker with an unknown inline orientation", t => {
    // Cropper resets values above 8 but applies no transform, even inside a comment.
    const jpeg = Buffer.from(
        "ffd8fffe0026ffe1002245786966000049492a0008000000010012010300010000000900000000000000ffd9",
        "hex"
    );
    const initialImage = "data:image/jpeg;base64," + jpeg.toString("base64");
    const encode = mockBase64Encoder(t);
    const { currentCropper, sinks } = setup(t, undefined, { initialImage, checkOrientation: true });
    t.after(sinks.dispose);
    const cropper = currentCropper();
    const { url, imageData } = cropper;
    assert.equal(encode.mock.callCount(), 1);
    assert.notEqual(url, initialImage);
    assert.deepEqual(imageData, { rotate: 0, scaleX: 1, scaleY: 1 });

    Uint8Array.prototype.toBase64 = undefined;
    cropper.replace(initialImage);
    assert.equal(cropper.url, url);
    assert.deepEqual(cropper.imageData, imageData);
});

for (const encoder of ["native", "fallback"]) {
    test(`requires both JPEG start marker bytes for inline EXIF rotation (${encoder} encoder)`, t => {
        const encode = mockBase64Encoder(t);
        if (encoder === "fallback") Uint8Array.prototype.toBase64 = undefined;
        const inline = marker =>
            "data:image/jpeg;base64," + exifJpeg(6, { prefix: Buffer.from(marker, "hex") }).toString("base64");
        const initialImage = inline("00d8");
        const { currentCropper, sinks } = setup(t, undefined, { initialImage, checkOrientation: true });
        t.after(sinks.dispose);
        const cropper = currentCropper();
        assert.equal(cropper.image.src, initialImage);

        cropper.replace(inline("ff00"));
        assert.equal(cropper.image.src, inline("ff00"));

        assert.equal(encode.mock.callCount(), 0);
        cropper.replace(inline("ffd8"));
        assert.equal(encode.mock.callCount(), encoder === "native" ? 1 : 0);
        finishLoading(cropper, 320, 240);
        assert.equal(cropper.getImageData().rotate, 90);
    });
}

test("preserves inline URLs for upright and truncated EXIF data without encoding", t => {
    const jpeg = exifJpeg(1);
    const inline = bytes => "data:image/jpeg;base64, " + bytes.toString("base64");
    const initialImage = inline(jpeg);
    mockBase64Decoder(t);
    const encode = mockBase64Encoder(t);
    const { currentCropper, sinks } = setup(t, undefined, { initialImage, checkOrientation: true });
    t.after(sinks.dispose);
    const cropper = currentCropper();
    assert.equal(cropper.url, initialImage);
    const truncated = inline(jpeg.subarray(0, 31));
    cropper.replace(truncated);
    assert.equal(cropper.url, truncated);
    assert.equal(encode.mock.callCount(), 0);
});

test("skips inline JPEGs above the EXIF limit on mount and replacement", async t => {
    const { window, document, CropperComponent } = setupDOM(t);
    // Keep multi-megabyte URLs out of jsdom's image loader while retaining the src attribute.
    const sources = new WeakMap();
    t.mock.getter(window.HTMLImageElement.prototype, "src", function () {
        return sources.get(this) ?? "";
    });
    t.mock.setter(window.HTMLImageElement.prototype, "src", function (url) {
        sources.set(this, url);
        this.setAttribute("src", "image.jpg");
    });
    const element = document.querySelector("#cropper-image");
    const prefix = "data:image/jpeg;base64,";
    const oversized = prefix + "A".repeat(4 * 1024 * 1024 + 4);
    const atLimit = prefix + "A".repeat(4 * 1024 * 1024);
    const rotated = prefix + exifJpeg(6).toString("base64");
    const decode = mockBase64Decoder(t);
    const image$ = Stream.never();
    const sinks = CropperComponent({
        DOM: {},
        image$: image$.startWith(oversized),
        props$: Stream.of({ checkOrientation: true })
    });
    let cropper;
    sinks.cropper$.addListener({ next: value => (cropper = value) });
    mountImage(sinks, element);
    t.after(sinks.dispose);

    assert.equal(decode.mock.callCount(), 0);
    assert.ok(cropper.image.src === oversized);

    image$.shamefullySendNext(atLimit);
    await Promise.resolve();
    assert.equal(decode.mock.callCount(), 1);

    image$.shamefullySendNext(oversized);
    await Promise.resolve();
    assert.equal(decode.mock.callCount(), 1);
    assert.ok(cropper.image.src === oversized);

    const otherImage = "data:image/png;base64,AA==";
    cropper.replace(otherImage);
    assert.equal(cropper.image.src, otherImage);
    image$.shamefullySendNext(oversized);
    await Promise.resolve();
    assert.equal(decode.mock.callCount(), 1);
    assert.ok(cropper.image.src === oversized);

    image$.shamefullySendNext(rotated);
    await Promise.resolve();
    assert.equal(decode.mock.callCount(), 2);
    assert.equal(cropper.imageData.rotate, 90);

    assert.equal(cropper.replace(oversized), cropper);
    assert.equal(decode.mock.callCount(), 2);
    assert.ok(cropper.image.src === oversized);

    assert.equal(cropper.replace(atLimit, false), cropper);
    assert.equal(decode.mock.callCount(), 3);
    finishLoading(cropper, 240, 240);
    assert.equal(cropper.ready, true);

    const clone = cropper.image;
    const rotation = cropper.imageData.rotate;
    assert.notEqual(rotation, 90);
    assert.equal(cropper.replace(rotated, true), cropper);
    assert.equal(cropper.image, clone);
    assert.equal(cropper.image.src, rotated);
    assert.equal(decode.mock.callCount(), 3);
    assert.equal(cropper.imageData.rotate, rotation);

    assert.equal(cropper.replace(rotated), cropper);
    assert.equal(decode.mock.callCount(), 4);
    assert.equal(cropper.imageData.rotate, 90);
});

function setupOrientationRequests(t, { initialImage = "initial.jpg", loadOriginal = true } = {}) {
    const { window } = new JSDOM('<div><img id="cropper-image"></div>', {
        pretendToBeVisual: true,
        url: "https://example.test/"
    });
    installDOMGlobals(t, window, "CustomEvent");
    t.mock.timers.enable({ apis: ["setTimeout"] });

    const finishOriginalLoad = observeOriginalLoads(t, window);
    const requests = [];
    t.mock.method(globalThis, "fetch", (url, { signal, credentials, redirect }) => {
        return new Promise((resolve, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason), { once: true });
            requests.push({
                url,
                signal,
                credentials,
                redirect,
                reject,
                respond(body, init) {
                    signal.addEventListener("abort", () => body?.cancel().catch(() => {}), { once: true });
                    resolve(new Response(body, init));
                },
                complete(buffer) {
                    resolve(new Response(buffer, { headers: { "content-type": "image/jpeg" } }));
                }
            });
        });
    });

    const { document } = window;
    const { CropperComponent } = require("..");
    const element = document.querySelector("#cropper-image");
    const image$ = Stream.never();
    const error = t.mock.fn();
    const sinks = CropperComponent({
        DOM: {},
        image$: image$.startWith(initialImage),
        props$: Stream.of({ checkOrientation: true, error })
    });
    let cropper;
    sinks.cropper$.addListener({ next: value => (cropper = value) });
    mountImage(sinks, element);
    if (loadOriginal) finishOriginalLoad("load");
    t.after(sinks.dispose);
    const ready = t.mock.fn();
    element.addEventListener("ready", ready);

    const finishImageLoad = (width = 320, height = 240) => {
        finishLoading(cropper, width, height);
        assert.equal(cropper.ready, true);
        assert.equal(cropper.getImageData().naturalWidth, width);
        assert.equal(cropper.getImageData().naturalHeight, height);
    };

    return { cropper, document, element, error, finishImageLoad, finishOriginalLoad, image$, ready, requests, window };
}

test("loads only the final streamed URL from a synchronous burst with orientation checking", async t => {
    const { cropper, element, finishImageLoad, finishOriginalLoad, image$, ready, requests } =
        setupOrientationRequests(t);
    requests[0].complete(new ArrayBuffer(16));
    await setImmediate();
    finishImageLoad();
    const replace = t.mock.method(cropper, "replace");

    ["second.jpg", "third.jpg", "final.jpg"].forEach(url => image$.shamefullySendNext(url));
    assert.equal(requests.length, 1);
    await Promise.resolve();

    assert.deepEqual(
        replace.mock.calls.map(call => call.arguments),
        [["final.jpg"]]
    );
    assert.equal(requests.length, 1);
    finishOriginalLoad("load");
    assert.deepEqual(
        requests.slice(1).map(request => request.url),
        ["https://example.test/final.jpg"]
    );
    requests[1].complete(new ArrayBuffer(16));
    await setImmediate();
    finishImageLoad();
    assert.equal(element.getAttribute("src"), "final.jpg");
    assert.equal(ready.mock.callCount(), 2);

    await setImmediate();
    image$.shamefullySendNext("later.jpg");
    await Promise.resolve();
    finishOriginalLoad("load");
    assert.deepEqual(
        requests.slice(1).map(request => request.url),
        ["https://example.test/final.jpg", "https://example.test/later.jpg"]
    );
    requests[2].complete(new ArrayBuffer(16));
    await setImmediate();
    finishImageLoad();
    assert.equal(element.getAttribute("src"), "later.jpg");
    assert.equal(ready.mock.callCount(), 3);
    cropper.destroy();
});

test("preserves the order of streamed and imperative replacements", async t => {
    const { element, image$, currentCropper, sinks } = setup(t, undefined, { initialImage: "first.png" });
    t.after(sinks.dispose);
    const cropper = currentCropper();
    const load = t.mock.method(cropper, "load");

    image$.shamefullySendNext("superseded.png");
    assert.equal(cropper.replace("direct.png"), cropper);
    await Promise.resolve();
    assert.equal(element.getAttribute("src"), "direct.png");

    cropper.replace("direct-again.png");
    image$.shamefullySendNext("streamed.png");
    assert.equal(element.getAttribute("src"), "direct-again.png");
    await Promise.resolve();
    assert.equal(element.getAttribute("src"), "streamed.png");
    assert.deepEqual(
        load.mock.calls.map(call => call.arguments),
        [["direct.png"], ["direct-again.png"], ["streamed.png"]]
    );
});

test("gates remote EXIF correction on the original image load", async t => {
    const blocked = "https://images.test/blocked.jpg";
    const allowed = "https://images.test/allowed.jpg";
    const { cropper, error, finishImageLoad, finishOriginalLoad, image$, ready, requests } = setupOrientationRequests(
        t,
        { initialImage: blocked, loadOriginal: false }
    );
    const jpeg = () => Uint8Array.from(exifJpeg(6)).buffer;

    // Model an img-src rejection despite a metadata endpoint that would return an oriented JPEG.
    assert.equal(requests.length, 0);
    finishOriginalLoad("error");
    assert.equal(error.mock.callCount(), 1);
    assert.equal(cropper.ready, false);
    await Promise.resolve();

    image$.shamefullySendNext(allowed);
    await Promise.resolve();
    assert.equal(requests.length, 0);
    finishOriginalLoad("load");
    requests[0].complete(jpeg());
    await setImmediate();
    assert.match(cropper.image.src, /^data:image\/jpeg;base64,/);
    assert.equal(cropper.imageData.rotate, 90);
    finishImageLoad();

    cropper.replace(blocked);
    assert.equal(cropper.ready, false);
    finishOriginalLoad("error");
    assert.equal(requests.length, 1);
    assert.equal(error.mock.callCount(), 2);
    assert.equal(ready.mock.callCount(), 1);
    assert.equal(cropper.ready, false);
    await Promise.resolve();

    cropper.replace(allowed);
    assert.equal(requests.length, 1);
    finishOriginalLoad("load");
    requests[1].complete(jpeg());
    await setImmediate();
    assert.equal(cropper.imageData.rotate, 90);
    finishImageLoad();
    assert.equal(ready.mock.callCount(), 2);
});

test("falls back to the original image on EXIF redirects during mount and full replacement", async t => {
    const { cropper, error, finishImageLoad, finishOriginalLoad, ready, requests } = setupOrientationRequests(t);

    const checkFallback = async (request, path) => {
        assert.equal(request.redirect, "error");
        request.reject(new TypeError("Unexpected redirect"));
        await setImmediate();

        assert.equal(new URL(cropper.image.src).pathname, path);
        assert.equal(cropper.imageData.rotate, undefined);
        finishImageLoad();
    };

    await checkFallback(requests[0], "/initial.jpg");
    cropper.replace("replacement.jpg");
    finishOriginalLoad("load");
    await checkFallback(requests[1], "/replacement.jpg");
    assert.equal(ready.mock.callCount(), 2);
    assert.equal(error.mock.callCount(), 0);
});

test("clears image geometry while probing a remote replacement and after failure", async t => {
    const { cropper, error, finishImageLoad, finishOriginalLoad } = setupOrientationRequests(t);
    t.mock.timers.tick(3000);
    finishImageLoad();

    const url = "https://images.test/retry.jpg";
    error.mock.mockImplementation(() => cropper.getImageData());
    cropper.replace(url);
    assert.deepEqual(cropper.getImageData(), {});
    finishOriginalLoad("error");
    assert.deepEqual(error.mock.calls[0].result, {});
    assert.deepEqual(cropper.getImageData(), {});

    await Promise.resolve();
    cropper.replace(url);
    assert.equal(finishOriginalLoad("load"), url);
    t.mock.timers.tick(3000);
    finishImageLoad(640, 480);

    const geometry = cropper.getImageData();
    cropper.replace("same-size.jpg", true);
    assert.deepEqual(cropper.getImageData(), geometry);
});

for (const firstFailure of ["mounted image", "probe"]) {
    test(`reports a remote replacement failure once when the ${firstFailure} fails first`, async t => {
        const { cropper, element, error, finishImageLoad, finishOriginalLoad, image$, ready, requests, window } =
            setupOrientationRequests(t);
        t.mock.timers.tick(3000);
        finishImageLoad();

        const url = "https://images.test/retry.jpg";
        image$.shamefullySendNext(url);
        await Promise.resolve();
        const mountedError = new window.Event("error");
        const failMounted = () => element.dispatchEvent(mountedError);
        const failProbe = () => finishOriginalLoad("error");
        const [failFirst, failSecond] =
            firstFailure === "mounted image" ? [failMounted, failProbe] : [failProbe, failMounted];
        failFirst();
        assert.equal(error.mock.callCount(), 1);
        assert.equal(error.mock.calls[0].this, element);
        if (firstFailure === "mounted image") assert.equal(error.mock.calls[0].arguments[0], mountedError);
        failSecond();
        assert.equal(error.mock.callCount(), 1);
        assert.equal(requests.length, 1);
        assert.equal(cropper.ready, false);
        await Promise.resolve();

        image$.shamefullySendNext(url);
        await Promise.resolve();
        assert.equal(finishOriginalLoad("load"), url);
        t.mock.timers.tick(3000);
        finishImageLoad();
        assert.equal(ready.mock.callCount(), 2);
    });
}

test("keeps a fallback requested by a mounted image error when the probe also fails", async t => {
    const { cropper, element, error, finishImageLoad, finishOriginalLoad, ready, window } = setupOrientationRequests(t);
    t.mock.timers.tick(3000);
    finishImageLoad();

    const fallback = "https://images.test/fallback.jpg";
    error.mock.mockImplementationOnce(() => cropper.replace(fallback));
    cropper.replace("https://images.test/blocked.jpg");
    element.dispatchEvent(new window.Event("error"));
    finishOriginalLoad("error");
    assert.equal(error.mock.callCount(), 1);
    await Promise.resolve();

    assert.equal(finishOriginalLoad("load"), fallback);
    t.mock.timers.tick(3000);
    finishImageLoad();
    assert.equal(ready.mock.callCount(), 2);
});

for (const [orientation, fragmented] of [
    [2, false],
    [3, false],
    [4, false],
    [5, false],
    [6, false],
    [6, true],
    [7, false],
    [8, false]
]) {
    const delivery = fragmented ? "across chunks" : "in one chunk";
    test(`corrects EXIF orientation ${orientation} after APP1 bytes in a comment ${delivery}`, async t => {
        const { cropper, finishImageLoad, requests } = setupOrientationRequests(t);
        const prefix = Buffer.from("ffd8fffe0004ffe1", "hex");
        const expected = exifJpeg(1, { prefix });
        const jpeg = exifJpeg(orientation, { prefix });
        requests[0].complete(
            fragmented
                ? new ReadableStream({
                      start(controller) {
                          jpeg.forEach(byte => controller.enqueue(Uint8Array.of(byte)));
                          controller.close();
                      }
                  })
                : jpeg
        );
        await setImmediate();

        finishImageLoad();
        const transform = () => {
            const { rotate, scaleX, scaleY } = cropper.getImageData();
            return { rotate, scaleX, scaleY };
        };
        const corrected = transform();
        assert.equal(cropper.image.src, `data:image/jpeg;base64,${expected.toString("base64")}`);
        if (orientation === 6) assert.equal(corrected.rotate, 90);

        // Inline JPEGs use Cropper.js's own orientation handling.
        cropper.replace(`data:image/jpeg;base64,${exifJpeg(orientation).toString("base64")}`);
        finishImageLoad();
        assert.deepEqual(corrected, transform());
    });
}

test("applies EXIF rotation after a JPEG TEM marker split across chunks", async t => {
    const { cropper, finishImageLoad, requests } = setupOrientationRequests(t);
    // Little-endian TIFF directory with image width followed by orientation 6.
    const app1 = Buffer.from(
        "ffe1002e45786966000049492a0008000000020000010300010000004001000012010300010000000600000000000000",
        "hex"
    );
    requests[0].complete(
        new ReadableStream({
            start(controller) {
                controller.enqueue(Uint8Array.of(0xff, 0xd8, 0xff));
                controller.enqueue(Uint8Array.of(0x01));
                controller.enqueue(app1);
                controller.enqueue(Uint8Array.of(0xff, 0xd9));
                controller.close();
            }
        })
    );
    await setImmediate();

    finishImageLoad();
    assert.equal(cropper.getImageData().rotate, 90);
});

for (const [description, header, expectedReads] of [
    ["a TEM marker followed by end of image", "ffd8ff01ffd9"],
    [
        "normal orientation after APP1 bytes in a comment",
        Buffer.concat([Buffer.from("ffd8fffe0004ffe1", "hex"), exifSegment(1)]).toString("hex"),
        38
    ],
    ["normal orientation", jpegHeader(1).toString("hex"), 32],
    [
        "big-endian orientation count 0",
        "ffd8ffe100224578696600004d4d002a00000008000101120003000000000006000000000000",
        30
    ],
    [
        "big-endian orientation count 2",
        "ffd8ffe100224578696600004d4d002a00000008000101120003000000020006000000000000",
        30
    ],
    ["big-endian LONG orientation", "ffd8ffe100224578696600004d4d002a00000008000101120004000000010006000000000000", 26],
    [
        "little-endian orientation count 0",
        "ffd8ffe1002245786966000049492a0008000000010012010300000000000600000000000000",
        30
    ],
    [
        "little-endian orientation count 2",
        "ffd8ffe1002245786966000049492a0008000000010012010300020000000600000000000000",
        30
    ],
    [
        "little-endian LONG orientation",
        "ffd8ffe1002245786966000049492a0008000000010012010400010000000600000000000000",
        26
    ],
    ["big-endian orientation 9", "ffd8ffe100224578696600004d4d002a00000008000101120003000000010009000000000000", 32],
    [
        "big-endian orientation 65535",
        "ffd8ffe100224578696600004d4d002a0000000800010112000300000001ffff000000000000",
        32
    ],
    ["little-endian orientation 9", "ffd8ffe1002245786966000049492a0008000000010012010300010000000900000000000000", 32],
    [
        "little-endian orientation 65535",
        "ffd8ffe1002245786966000049492a000800000001001201030001000000ffff000000000000",
        32
    ],
    ["no orientation tag", "ffd8ffe1002245786966000049492a0008000000010000010300010000000100000000000000", 24],
    ["no EXIF segment", "ffd8ffffe00006ffe10000ffda"],
    ["invalid JPEG marker prefix", "ffd800e1"],
    ["invalid APP1 length", "ffd8ffe10001"],
    ["APP1 too short for EXIF", "ffd8ffe10008"],
    ["non-EXIF APP1", "ffd8ffe1ffff45786970"],
    ["invalid TIFF byte order", "ffd8ffe100224578696600004d49002a00000008000101120003000000010006000000000000", 14],
    ["invalid TIFF magic number", "ffd8ffe100224578696600004d4d002b00000008000101120003000000010006000000000000", 16],
    ["EXIF directory inside the TIFF header", "ffd8ffe100104578696600004d4d002a00000004"],
    ["truncated EXIF directory", "ffd8ffe100104578696600004d4d002afffffffe"],
    ["missing EXIF directory entry", "ffd8ffe100124578696600004d4d002a000000080001"],
    ["truncated orientation value", "ffd8ffe1001b4578696600004d4d002a000000080001011200030000000100", 24]
]) {
    test(`loads the original JPEG before metadata EOF with ${description}`, async t => {
        const { cropper, finishImageLoad, ready, requests } = setupOrientationRequests(t);
        const encode = t.mock.method(require("../dist/jpeg-url"), "correctedJpegUrl");
        const cancel = t.mock.fn();
        const chunks = [...Buffer.from(header, "hex")].map(byte => Uint8Array.of(byte));
        const pull = t.mock.fn(controller => {
            const chunk = chunks.shift();
            if (chunk) controller.enqueue(chunk);
        });
        requests[0].respond(new ReadableStream({ pull, cancel }, { highWaterMark: 0 }), {
            headers: { "content-type": "image/jpeg" }
        });
        await setImmediate();

        assert.equal(pull.mock.callCount(), expectedReads ?? header.length / 2);
        assert.equal(cancel.mock.callCount(), 1);
        assert.equal(requests[0].signal.aborted, true);
        assert.equal(encode.mock.callCount(), 0);
        assert.equal(new URL(cropper.image.src).pathname, "/initial.jpg");
        finishImageLoad();
        assert.equal(ready.mock.callCount(), 1);
        const { rotate, scaleX, scaleY } = cropper.getImageData();
        assert.deepEqual({ rotate, scaleX, scaleY }, { rotate: 0, scaleX: 1, scaleY: 1 });
    });
}

for (const [crossOrigin, query, credentials] of [
    ["anonymous", "", "same-origin"],
    ["use-credentials", "?size=large", "include"]
]) {
    test(`sets the cross-origin EXIF request URL and credentials for crossOrigin=${crossOrigin}`, async t => {
        const url = `https://images.test/photo.jpg${query}`;
        const { cropper, element, finishOriginalLoad, requests, finishImageLoad } = setupOrientationRequests(t, {
            initialImage: url,
            loadOriginal: false
        });
        t.mock.method(Date, "now", () => 123456789);
        element.crossOrigin = crossOrigin;
        finishOriginalLoad("load");

        assert.equal(requests.length, 1);
        assert.equal(requests[0].url, `${url}${query ? "&" : "?"}timestamp=123456789`);
        assert.equal(requests[0].credentials, credentials);
        assert.equal(element.src, url);

        const parse = t.mock.method(globalThis, "URL");
        const jpeg = exifJpeg(6);
        requests[0].complete(jpeg);
        await setImmediate();

        const { image } = cropper;
        assert.match(image.src, /^data:image\/jpeg;base64,/);
        assert.equal(image.crossOrigin, crossOrigin);
        assert.ok(!parse.mock.calls.some(call => call.arguments[0] === image.src));
        finishImageLoad();
    });
}

test("loads the original JPEG when the EXIF response has no body", async t => {
    const { cropper, error, finishImageLoad, ready, requests } = setupOrientationRequests(t);
    requests[0].respond(null, { status: 204, headers: { "content-type": "image/jpeg" } });
    await setImmediate();

    assert.equal(new URL(cropper.image.src).pathname, "/initial.jpg");
    finishImageLoad();
    assert.equal(ready.mock.callCount(), 1);
    assert.equal(error.mock.callCount(), 0);
});

for (const { url, status, contentType, rotation } of [
    { url: "blob:null/oriented", status: 200, rotation: 90 },
    { url: "https://example.test/oriented.jpg", status: 200, rotation: undefined },
    { url: "https://example.test/oriented.jpg", status: 200, contentType: "image/jpeg", rotation: 90 },
    { url: "https://example.test/oriented.jpg", status: 403, contentType: "image/jpeg", rotation: undefined },
    { url: "https://example.test/oriented.jpg", status: 404, contentType: "image/jpeg", rotation: undefined },
    { url: "https://example.test/oriented.jpg", status: 200, contentType: "Image/JPEG", rotation: 90 },
    { url: "https://example.test/oriented.jpg", status: 200, contentType: "image/jpeg; profile=test", rotation: 90 },
    { url: "https://example.test/oriented.jpg", status: 200, contentType: "image/png", rotation: undefined }
]) {
    test(`applies EXIF rotation ${rotation ?? "fallback"} for ${url} with status ${status} and type ${contentType}`, async t => {
        const { element, cropper, finishImageLoad, finishOriginalLoad, requests } = setupOrientationRequests(t, {
            initialImage: url,
            loadOriginal: false
        });
        element.crossOrigin = "anonymous";
        const jpeg = exifJpeg(6);
        finishOriginalLoad("load");
        assert.equal(requests[0].url, url);
        requests[0].respond(
            new ReadableStream({
                start(controller) {
                    controller.enqueue(jpeg);
                    controller.close();
                }
            }),
            { status, headers: contentType ? { "content-type": contentType } : {} }
        );
        await setImmediate();

        assert.equal(cropper.imageData.rotate, rotation);
        if (rotation === undefined) {
            assert.equal(cropper.imageData.scaleX, undefined);
            assert.equal(cropper.imageData.scaleY, undefined);
            assert.equal(cropper.image.src.replace(/\?timestamp=\d+$/, ""), url);
        } else {
            assert.match(cropper.image.src, /^data:image\/jpeg;base64,/);
        }
        finishImageLoad();
    });
}

for (const hasAbortController of [true, false]) {
    const scenario = hasAbortController ? "after EXIF processing" : "without AbortController";
    test(`reports a clone exception once and retries the same URL ${scenario}`, async t => {
        const { cropper, document, element, error, finishImageLoad, finishOriginalLoad, image$, ready, requests } =
            setupOrientationRequests(t, { loadOriginal: false });
        const uncreate = t.mock.method(cropper, "uncreate");
        error.mock.mockImplementation(() => uncreate.mock.callCount());
        const failure = new Error("Could not create the image clone");
        const createElement = document.createElement.bind(document);
        const create = t.mock.method(document, "createElement", (tag, ...args) => {
            if (tag === "img") throw failure;
            return createElement(tag, ...args);
        });

        const { AbortController } = globalThis;
        try {
            if (!hasAbortController) globalThis.AbortController = undefined;
            finishOriginalLoad("load");
        } finally {
            globalThis.AbortController = AbortController;
        }
        assert.equal(requests.length, hasAbortController ? 1 : 0);
        if (hasAbortController) requests[0].complete(new ArrayBuffer(16));
        await setImmediate();
        create.mock.restore();

        assertCropperError(error, element, failure);
        assert.equal(error.mock.calls[0].result, 1, "cleanup runs before error notification");
        assert.equal(ready.mock.callCount(), 0);

        image$.shamefullySendNext("initial.jpg");
        await Promise.resolve();
        assert.equal(finishOriginalLoad("load"), "https://example.test/initial.jpg");
        requests.at(-1).complete(new ArrayBuffer(16));
        await setImmediate();
        finishImageLoad();
        assert.equal(ready.mock.callCount(), 1);
        assert.equal(error.mock.callCount(), 1);
    });
}

test("loads without EXIF and reports clone failures when AbortController is unavailable", t => {
    const { cropper, error, finishImageLoad, finishOriginalLoad, requests, window } = setupOrientationRequests(t, {
        loadOriginal: false
    });
    const { AbortController } = globalThis;
    try {
        globalThis.AbortController = undefined;
        finishOriginalLoad("load");
    } finally {
        globalThis.AbortController = AbortController;
    }

    assert.equal(requests.length, 0);
    assert.equal(new URL(cropper.image.src).pathname, "/initial.jpg");
    finishImageLoad();

    cropper.replace("failed.jpg");
    try {
        globalThis.AbortController = undefined;
        finishOriginalLoad("load");
    } finally {
        globalThis.AbortController = AbortController;
    }
    cropper.image.dispatchEvent(new window.Event("error"));
    assert.equal(error.mock.callCount(), 1);
});

test("keeps the replacement EXIF URL stable when the document base changes during image loading", t => {
    const { cropper, document, finishOriginalLoad, requests } = setupOrientationRequests(t);
    const base = document.createElement("base");
    base.href = "https://example.test/before/";
    document.head.appendChild(base);

    cropper.replace("replacement.jpg");
    assert.equal(requests.length, 1);
    base.href = "https://example.test/after/";
    const loadedUrl = finishOriginalLoad("load");

    assert.equal(loadedUrl, "https://example.test/before/replacement.jpg");
    assert.equal(requests.length, 2);
    assert.equal(requests[1].url, loadedUrl);
});

test("reloads a same-size replacement while the original orientation image is pending", t => {
    const { cropper, finishImageLoad, finishOriginalLoad, requests } = setupOrientationRequests(t, {
        loadOriginal: false
    });

    assert.equal(cropper.replace("replacement.jpg", true), cropper);
    finishOriginalLoad("load", 0);
    assert.equal(requests.length, 0);
    finishOriginalLoad("load");
    assert.equal(requests[0].url, "https://example.test/replacement.jpg");
    t.mock.timers.tick(3000);
    finishImageLoad();
});

test("ignores original image load events after replacement or disposal", async t => {
    const { cropper, finishOriginalLoad, image$, requests } = setupOrientationRequests(t, { loadOriginal: false });

    image$.shamefullySendNext("latest.jpg");
    await Promise.resolve();
    finishOriginalLoad("load", 0);
    assert.equal(requests.length, 0);

    cropper.destroy();
    finishOriginalLoad("load", 1);
    finishOriginalLoad("error", 1);
    assert.equal(requests.length, 0);
});

test("times out stalled orientation requests and cancels superseded requests", async t => {
    const { cropper, document, element, error, finishImageLoad, finishOriginalLoad, image$, ready, requests, window } =
        setupOrientationRequests(t);

    assert.equal(cropper.reloading, true);
    t.mock.timers.tick(2999);
    assert.equal(cropper.ready, false);
    t.mock.timers.tick(1);
    finishImageLoad();
    assert.equal(ready.mock.callCount(), 1);

    image$.shamefullySendNext("superseded.jpg");
    await Promise.resolve();
    finishOriginalLoad("load");
    t.mock.timers.tick(1000);
    const superseded = requests.at(-1);
    image$.shamefullySendNext("latest.jpg");
    await Promise.resolve();
    finishOriginalLoad("load");
    assert.equal(superseded.signal.aborted, true);

    t.mock.timers.tick(2000);
    assert.equal(cropper.reloading, true);
    assert.equal(superseded.signal.aborted, true);
    assert.equal(ready.mock.callCount(), 1);
    t.mock.timers.tick(1000);

    cropper.image.dispatchEvent(new window.Event("load"));
    const failedSizingImage = cropper.sizingImage;
    const sizingError = new window.Event("error");
    failedSizingImage.dispatchEvent(sizingError);
    assert.equal(failedSizingImage.isConnected, false);
    assert.deepEqual([...document.images], [element]);
    assert.equal(error.mock.callCount(), 1);
    assert.equal(error.mock.calls[0].arguments[0].detail, sizingError);

    image$.shamefullySendNext("recovered.jpg");
    await Promise.resolve();
    finishOriginalLoad("load");
    t.mock.timers.tick(3000);
    finishImageLoad();

    assert.equal(ready.mock.callCount(), 2);
    assert.deepEqual(
        [...document.images].map(image => new URL(image.src).pathname),
        ["/recovered.jpg", "/recovered.jpg", "/recovered.jpg"]
    );
});

test("skips an EXIF response body when the image is replaced before the first read", async t => {
    const { cropper, error, finishImageLoad, finishOriginalLoad, ready, requests } = setupOrientationRequests(t);
    const pull = t.mock.fn();
    const body = new ReadableStream({ pull }, { highWaterMark: 0 });

    requests[0].complete(body);
    cropper.replace("latest.jpg");
    await setImmediate();

    assert.equal(requests[0].signal.aborted, true);
    assert.equal(pull.mock.callCount(), 0);
    assert.equal(body.locked, false);
    assert.equal(ready.mock.callCount(), 0);

    finishOriginalLoad("load");
    requests[1].complete(new ArrayBuffer(8));
    await setImmediate();
    assert.equal(new URL(cropper.image.src).pathname, "/latest.jpg");
    finishImageLoad();
    assert.equal(ready.mock.callCount(), 1);
    assert.equal(error.mock.callCount(), 0);
});

test("ignores a late EXIF chunk when an image is replaced during a read", async t => {
    const { cropper, error, finishImageLoad, finishOriginalLoad, ready, requests } = setupOrientationRequests(t);
    const pull = t.mock.fn();
    const body = new ReadableStream({ pull }, { highWaterMark: 0 });
    requests[0].complete(body);
    await setImmediate();
    assert.equal(pull.mock.callCount(), 1);
    const [controller] = pull.mock.calls[0].arguments;

    cropper.replace("latest.jpg");
    const pendingImage = cropper.image;
    assert.equal(requests[0].signal.aborted, true);
    controller.enqueue(Uint8Array.of(0xff, 0xd8, 0xff, 0xda));
    await setImmediate();
    assert.equal(body.locked, false);
    assert.equal(cropper.image, pendingImage);
    assert.equal(ready.mock.callCount(), 0);

    finishOriginalLoad("load");
    requests[1].complete(new ArrayBuffer(8));
    await setImmediate();
    assert.equal(new URL(cropper.image.src).pathname, "/latest.jpg");
    finishImageLoad();
    assert.equal(ready.mock.callCount(), 1);
    assert.equal(error.mock.callCount(), 0);
});

test("loads the original JPEG when reading its EXIF response body fails", async t => {
    const { cropper, error, finishImageLoad, ready, requests } = setupOrientationRequests(t);
    let bodyController;
    const body = new ReadableStream({
        start(controller) {
            bodyController = controller;
            controller.enqueue(jpegHeader(6));
        }
    });
    requests[0].respond(body, { headers: { "content-type": "image/jpeg" } });
    await setImmediate();
    assert.equal(ready.mock.callCount(), 0);

    bodyController.error(new TypeError("Response body interrupted"));
    await setImmediate();

    assert.equal(new URL(cropper.image.src).pathname, "/initial.jpg");
    finishImageLoad();
    assert.equal(ready.mock.callCount(), 1);
    assert.equal(error.mock.callCount(), 0);
});

test("bounds decoded EXIF bytes even when the encoded Content-Length is smaller", async t => {
    const { cropper, finishImageLoad, finishOriginalLoad, image$, requests } = setupOrientationRequests(t);
    const byteLimit = 8 * 1024 * 1024;
    const jpeg = exifJpeg(6);
    const encode = t.mock.method(require("../dist/jpeg-url"), "correctedJpegUrl");
    const headers = { "content-type": "image/jpeg", "content-encoding": "gzip", "content-length": "16384" };
    const cancel = t.mock.fn();
    const chunks = [jpeg, new Uint8Array(byteLimit - jpeg.length), Uint8Array.of(0)];
    const pull = t.mock.fn(controller => controller.enqueue(chunks.shift()));
    requests[0].respond(new ReadableStream({ pull, cancel }, { highWaterMark: 0 }), { headers });
    await setImmediate();

    assert.equal(pull.mock.callCount(), 3);
    assert.equal(cancel.mock.callCount(), 1);
    assert.equal(requests[0].signal.aborted, true);
    assert.equal(encode.mock.callCount(), 0);
    assert.equal(cropper.reloading, false);
    assert.equal(new URL(cropper.image.src).pathname, "/initial.jpg");
    finishImageLoad();

    image$.shamefullySendNext("within-limit.jpg");
    await Promise.resolve();
    finishOriginalLoad("load");
    encode.mock.mockImplementationOnce(() => cropper.url);
    requests[1].respond(
        new ReadableStream({
            start(controller) {
                controller.enqueue(jpeg);
                controller.enqueue(new Uint8Array(byteLimit - jpeg.length));
                controller.close();
            }
        }),
        { headers: { "content-type": "image/jpeg" } }
    );
    await setImmediate();

    assert.equal(encode.mock.callCount(), 1);
    assert.equal(encode.mock.calls[0].arguments[0].bytes.byteLength, byteLimit);
    assert.equal(new URL(cropper.image.src).pathname, "/within-limit.jpg");
    finishImageLoad();

    image$.shamefullySendNext("oriented.jpg");
    await Promise.resolve();
    finishOriginalLoad("load");
    let body;
    requests[2].respond(
        new ReadableStream({
            start(controller) {
                body = controller;
                controller.enqueue(jpeg.subarray(0, 10));
                controller.enqueue(jpeg.subarray(10, -2));
            }
        }),
        { headers }
    );
    await setImmediate();
    assert.equal(encode.mock.callCount(), 1);
    assert.equal(cropper.reloading, true);

    body.enqueue(jpeg.subarray(-2));
    body.close();
    await setImmediate();
    assert.equal(encode.mock.callCount(), 2);
    assert.deepEqual(Buffer.from(cropper.image.src.split(",")[1], "base64").subarray(-2), jpeg.subarray(-2));
    assert.equal(cropper.imageData.rotate, 90);
    assert.match(cropper.image.src, /^data:image\/jpeg;base64,/);
    finishImageLoad();
});

test("fully replaces an image when a same-size replacement arrives before the initial EXIF request settles", async t => {
    const { cropper, element, finishImageLoad, finishOriginalLoad, ready, requests } = setupOrientationRequests(t);
    assert.equal(requests.length, 1);

    assert.equal(cropper.replace("replacement.jpg", true), cropper);
    assert.equal(requests[0].signal.aborted, true);
    assert.equal(requests.length, 1);
    assert.equal(element.getAttribute("src"), "replacement.jpg");
    assert.equal(ready.mock.callCount(), 0);

    finishOriginalLoad("load");
    assert.equal(requests.length, 2);
    assert.equal(new URL(requests[1].url).pathname, "/replacement.jpg");
    requests[1].complete(new ArrayBuffer(8));
    await setImmediate();
    assert.equal(new URL(cropper.image.src).pathname, "/replacement.jpg");
    finishImageLoad();
    assert.equal(ready.mock.callCount(), 1);
});

test("bounds EXIF requests from direct replacements and preserves the same-size fast path", async t => {
    const { cropper, element, finishImageLoad, finishOriginalLoad, image$, requests } = setupOrientationRequests(t);
    t.mock.timers.tick(3000);
    finishImageLoad();

    const image = cropper.image;
    cropper.setCropBoxData({ left: 20, top: 30, width: 100, height: 80 });
    const box = cropper.getCropBoxData();
    assert.equal(box.width, 100);
    assert.equal(cropper.replace("", true), cropper);
    cropper.disable();
    assert.equal(cropper.replace("ignored.jpg"), cropper);
    assert.equal(element.getAttribute("src"), "initial.jpg");
    cropper.enable();
    assert.equal(cropper.replace("same-size.jpg", true), cropper);
    assert.equal(cropper.ready, true);
    assert.equal(cropper.image, image);
    assert.deepEqual(cropper.getCropBoxData(), box);
    assert.equal(element.getAttribute("src"), "same-size.jpg");
    assert.equal(cropper.viewBoxImage.getAttribute("src"), "same-size.jpg");
    assert.equal(requests.length, 1);

    assert.equal(cropper.replace("stalled.jpg"), cropper);
    finishOriginalLoad("load");
    const stalled = requests.at(-1);
    t.mock.timers.tick(2999);
    assert.equal(stalled.signal.aborted, false);
    t.mock.timers.tick(1);
    assert.equal(stalled.signal.aborted, true);
    assert.equal(new URL(cropper.image.src).pathname, "/stalled.jpg");
    finishImageLoad();

    image$.shamefullySendNext("initial.jpg");
    await Promise.resolve();
    finishOriginalLoad("load");
    const pending = requests.at(-1);
    assert.equal(pending.url, "https://example.test/initial.jpg");
    image$.shamefullySendNext("initial.jpg");
    await Promise.resolve();
    finishOriginalLoad("load");
    assert.equal(requests.length, 3);

    const body = new ReadableStream({
        start(controller) {
            pending.signal.addEventListener("abort", () => controller.error(pending.signal.reason), { once: true });
        }
    });
    pending.respond(body, { headers: { "content-type": "image/jpeg" } });
    await setImmediate();
    assert.equal(body.locked, true);
    cropper.destroy();
    await setImmediate();
    assert.equal(pending.signal.aborted, true);
    assert.equal(body.locked, false);
    assert.equal(cropper.image, null);
});

test("restores original preview nodes and styles after rebuilding the cropper", async t => {
    const { document, image$, sinks, currentCropper } = setup(t, undefined, {
        preview: ".preview",
        background: false,
        center: false,
        guides: false,
        highlight: false,
        cropBoxMovable: false,
        cropBoxResizable: false
    });
    const first = document.createElement("div");
    const second = document.createElement("div");
    const button = document.createElement("button");
    first.className = second.className = "preview";
    first.style.width = "50%";
    first.append("Original ", button);
    document.body.append(first, second);

    const operations = [];
    [first, second].forEach((preview, index) => {
        Object.defineProperties(preview, {
            offsetWidth: {
                get: () => {
                    operations.push(`width ${index}`);
                    return 0;
                }
            },
            offsetHeight: {
                get: () => {
                    operations.push(`height ${index}`);
                    return 0;
                }
            }
        });
        const replaceChildren = preview.replaceChildren.bind(preview);
        t.mock.method(preview, "replaceChildren", (...children) => {
            operations.push(`replace ${index}`);
            replaceChildren(...children);
        });
    });
    const expectedOperations = ["width 0", "height 0", "width 1", "height 1", "replace 0", "replace 1"];

    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    const cropper = currentCropper();
    finishLoading(cropper, 320, 240);
    assert.deepEqual(operations, expectedOperations);
    assert.equal(first.firstChild.getAttribute("src"), "first.png");
    assert.equal(second.firstChild.getAttribute("src"), "first.png");
    assert.equal(cropper.cropper.classList.contains("cropper-bg"), false);
    assert.equal(cropper.face.classList.contains("cropper-invisible"), true);
    assert.equal(cropper.cropBox.querySelectorAll(".cropper-hidden").length, 15);

    image$.shamefullySendNext("second.png");
    await Promise.resolve();
    assert.equal(first.lastChild, button);
    assert.equal(first.firstChild.textContent, "Original ");
    operations.length = 0;
    finishLoading(cropper, 320, 240);
    assert.deepEqual(operations, expectedOperations);
    assert.equal(first.firstChild.getAttribute("src"), "second.png");
    sinks.dispose();

    assert.equal(first.lastChild, button);
    assert.equal(first.style.width, "50%");
    assert.equal(second.hasAttribute("style"), false);
    assert.equal(second.hasChildNodes(), false);
});

test("supports preview elements and collections across replacements", async t => {
    const { document, image$, sinks, currentCropper } = setup(t, undefined);
    const preview = document.createElement("div");
    const cropper = currentCropper();
    cropper.options.preview = preview;
    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    finishLoading(cropper, 320, 240);
    assert.equal(preview.firstChild.getAttribute("src"), "first.png");

    cropper.options.preview = [preview];
    image$.shamefullySendNext("second.png");
    await Promise.resolve();
    finishLoading(cropper, 320, 240);
    assert.equal(preview.firstChild.getAttribute("src"), "second.png");
    sinks.dispose();
    assert.equal(preview.hasChildNodes(), false);
});

test("restores original preview nodes on disposal when the preview array repeats an element", async t => {
    const { document, image$, sinks, currentCropper } = setup(t, undefined);
    const preview = document.createElement("div");
    const originalText = document.createTextNode("Original ");
    const originalButton = document.createElement("button");
    preview.append(originalText, originalButton);
    document.body.append(preview);

    const cropper = currentCropper();
    cropper.options.preview = [preview, preview];
    image$.shamefullySendNext("first.png");
    await Promise.resolve();
    finishLoading(cropper, 320, 240);
    assert.equal(preview.firstChild.getAttribute("src"), "first.png");

    sinks.dispose();
    assert.equal(preview.childNodes.length, 2);
    assert.equal(preview.firstChild, originalText);
    assert.equal(preview.lastChild, originalButton);
    assert.equal(preview.hasAttribute("style"), false);
    assert.equal(document.querySelector(".cropper-container"), null);
});
