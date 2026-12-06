const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setImmediate, setTimeout } = require("node:timers/promises");
const { JSDOM } = require("jsdom");
const { default: Stream } = require("xstream");

function setupDOM(t) {
    const { window } = new JSDOM('<div><img id="cropper-image"></div>', { pretendToBeVisual: true });
    t.after(() => window.close());
    const { document } = window;
    const { CustomEvent } = globalThis;
    Object.assign(globalThis, { window, document, CustomEvent: window.CustomEvent });
    t.after(() => {
        delete globalThis.window;
        delete globalThis.document;
        globalThis.CustomEvent = CustomEvent;
    });
    const { CropperComponent } = require("..");
    return { window, document, CropperComponent };
}

const setup = (t, props, export$, initialImage) => {
    const { window, document, CropperComponent } = setupDOM(t);
    const element = document.querySelector("#cropper-image");
    const image$ = Stream.never();
    const elements$ = Stream.create();
    const error = t.mock.fn();
    const sinks = CropperComponent({
        DOM: { select: () => ({ elements: () => elements$ }) },
        image$: initialImage === undefined ? image$ : image$.startWith(initialImage),
        export$,
        props$: Stream.of({ checkOrientation: false, autoCrop: false, error, ...props })
    });
    let cropper;
    sinks.cropper$.addListener({
        next: value => {
            cropper = value;
        }
    });
    elements$.shamefullySendNext([element]);
    return { window, document, element, elements$, image$, sinks, currentCropper: () => cropper, error };
};

test("cleans up a failed sizing attempt for the initial image", async t => {
    const { window, document, element, image$, currentCropper, error } = setup(t, undefined, undefined, "initial.png");
    const cropper = currentCropper();
    cropper.image.dispatchEvent(new window.Event("load"));
    const sizingError = new window.Event("error");
    error.mock.mockImplementation(() => image$.shamefullySendNext("initial.png"));
    cropper.sizingImage.dispatchEvent(sizingError);

    assert.deepEqual([...document.images], [element]);
    assert.equal(cropper.sizing, false);
    assert.equal(error.mock.callCount(), 1);
    assert.equal(error.mock.calls[0].arguments[0].detail, sizingError);

    await Promise.resolve();
    assert.equal(cropper.image.getAttribute("src"), "initial.png");
});

test("cleans up failed and canceled sizing attempts and readies the latest replacement", async t => {
    const { window, document, element, image$, currentCropper, error } = setup(t);
    const cropper = currentCropper();
    const ready = t.mock.fn();
    element.addEventListener("ready", ready);

    image$.shamefullySendNext("first.png");

    const malformedJpeg = "data:image/jpeg;base64,A";
    let currentImage = "first.png";
    for (const nextImage of ["second.png", malformedJpeg, "latest.png"]) {
        const clone = cropper.image;
        clone.dispatchEvent(new window.Event("load"));
        const sizingImage = cropper.sizingImage;
        assert.equal(clone.parentNode, element.parentNode);
        assert.equal(sizingImage.parentNode, document.body);

        image$.shamefullySendNext(currentImage);
        assert.equal(cropper.image, clone);
        assert.equal(cropper.sizingImage, sizingImage);
        image$.shamefullySendNext("");
        assert.ok(sizingImage.isConnected);
        cropper.options.checkOrientation = nextImage === malformedJpeg;
        assert.doesNotThrow(() => image$.shamefullySendNext(nextImage));
        assert.equal(clone.isConnected, false);
        assert.equal(sizingImage.isConnected, false);
        sizingImage.dispatchEvent(new window.Event("load"));
        sizingImage.dispatchEvent(new window.Event("error"));
        assert.equal(error.mock.callCount(), 0);
        assert.equal(ready.mock.callCount(), 0);

        if (nextImage === malformedJpeg) {
            assert.equal(cropper.image, null);
            cropper.options.checkOrientation = false;
            image$.shamefullySendNext(currentImage);
            assert.equal(cropper.image.getAttribute("src"), currentImage);
            image$.shamefullySendNext(nextImage);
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

test("readies each image when the initial crop synchronously requests a replacement", async t => {
    const readyImages = [];
    const { window, element, image$, sinks, currentCropper } = setup(t, {
        autoCrop: true,
        autoCropArea: 1,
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
    sinks.crop$.take(1).addListener({ next: () => image$.shamefullySendNext("second.png") });

    image$.shamefullySendNext("first.png");
    const replace = t.mock.method(cropper, "replace");
    finishLoading(window, cropper, 320);
    assert.deepEqual(readyImages, [["first.png", 320]]);

    await setTimeout(0);
    assert.equal(element.getAttribute("src"), "second.png");
    assert.equal(replace.mock.callCount(), 1);
    assert.deepEqual(readyImages, [["first.png", 320]]);
    finishLoading(window, cropper, 640);
    await setTimeout(0);
    assert.deepEqual(readyImages, [
        ["first.png", 320],
        ["second.png", 640]
    ]);
});

test("readies the fallback when a crop-triggered replacement fails", async t => {
    const readyImages = [];
    const { window, element, image$, sinks, currentCropper } = setup(t, {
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
    finishLoading(window, cropper, 320);
    assert.deepEqual(readyImages, ["first.png"]);

    await setTimeout(0);
    assert.equal(cropper.image.getAttribute("src"), "failed.png");
    cropper.image.dispatchEvent(new window.Event("error"));
    await Promise.resolve();
    assert.equal(cropper.image.getAttribute("src"), "fallback.png");
    finishLoading(window, cropper, 640);
    assert.deepEqual(readyImages, ["first.png", "fallback.png"]);
});

test("discards a crop-triggered replacement after the exposed cropper is destroyed", async t => {
    const { window, element, image$, sinks, currentCropper } = setup(t, { autoCrop: true });
    const cropper = currentCropper();
    sinks.crop$.take(1).addListener({ next: () => image$.shamefullySendNext("second.png") });

    image$.shamefullySendNext("first.png");
    finishLoading(window, cropper, 320);
    const replace = t.mock.method(cropper, "replace");
    cropper.destroy();
    const srcAfterDestroy = element.getAttribute("src");

    await setTimeout(0);
    assert.equal(replace.mock.callCount(), 0);
    assert.equal(element.getAttribute("src"), srcAfterDestroy);
    assert.equal(cropper.ready, false);
});

test("discards a crop-triggered replacement when disposed before it runs", async t => {
    const { window, element, image$, sinks, currentCropper } = setup(t, { autoCrop: true });
    const cropper = currentCropper();
    sinks.crop$.take(1).addListener({
        next: () => image$.shamefullySendNext("second.png")
    });

    image$.shamefullySendNext("first.png");
    finishLoading(window, cropper, 320);
    image$.shamefullySendNext("third.png");
    assert.equal(element.getAttribute("src"), "first.png");
    const replace = t.mock.method(cropper, "replace");
    sinks.dispose();
    const srcAfterDispose = element.getAttribute("src");
    await setTimeout(0);

    assert.equal(replace.mock.callCount(), 0);
    assert.equal(element.getAttribute("src"), srcAfterDispose);
    assert.equal(element.cropper, undefined);
});

function finishLoading(window, cropper, width) {
    cropper.image.dispatchEvent(new window.Event("load"));
    const sizingImage = cropper.sizingImage;
    sizingImage.width = width;
    sizingImage.height = 240;
    sizingImage.dispatchEvent(new window.Event("load"));
}

test("carries a deferred image to a remount without replacing the old image", async t => {
    const { window, document, element, elements$, image$, sinks, currentCropper } = setup(t, { autoCrop: true });
    const firstCropper = currentCropper();
    sinks.crop$.take(1).addListener({ next: () => image$.shamefullySendNext("second.png") });
    image$.shamefullySendNext("first.png");
    finishLoading(window, firstCropper, 320);
    const replaceOldImage = t.mock.method(firstCropper, "replace");

    const container = element.parentNode;
    element.remove();
    elements$.shamefullySendNext([]);
    const remounted = document.createElement("img");
    container.append(remounted);
    elements$.shamefullySendNext([remounted]);
    const cropper = currentCropper();
    assert.notEqual(cropper, firstCropper);
    assert.equal(remounted.getAttribute("src"), "second.png");
    finishLoading(window, cropper, 640);

    await setTimeout(0);
    assert.equal(replaceOldImage.mock.callCount(), 0);
    assert.equal(cropper.getImageData().naturalWidth, 640);
});

test("removes pending sizing images when the cropper is remounted", t => {
    const { window, document, element, elements$, image$, currentCropper, error } = setup(t);
    const container = element.parentNode;
    const firstCropper = currentCropper();
    const oldReady = t.mock.fn();
    element.addEventListener("ready", oldReady);
    image$.shamefullySendNext("first.png");

    const clone = firstCropper.image;
    clone.dispatchEvent(new window.Event("load"));
    const sizingImage = firstCropper.sizingImage;
    assert.equal(clone.parentNode, container);
    assert.equal(sizingImage.parentNode, document.body);

    element.remove();
    elements$.shamefullySendNext([]);
    assert.equal(clone.isConnected, false);
    assert.equal(sizingImage.isConnected, false);
    sizingImage.dispatchEvent(new window.Event("load"));
    sizingImage.dispatchEvent(new window.Event("error"));
    assert.equal(oldReady.mock.callCount(), 0);
    assert.equal(error.mock.callCount(), 0);

    const remounted = document.createElement("img");
    container.append(remounted);
    elements$.shamefullySendNext([remounted]);
    const cropper = currentCropper();
    assert.notEqual(cropper, firstCropper);
    assert.equal(remounted.getAttribute("src"), "first.png");
    cropper.image.dispatchEvent(new window.Event("load"));
    cropper.sizingImage.width = 320;
    cropper.sizingImage.height = 240;
    cropper.sizingImage.dispatchEvent(new window.Event("load"));
    assert.equal(cropper.ready, true);
});

test("exports only a positive crop and rejects saves before selection and after clear", async t => {
    const export$ = Stream.never();
    const { window, element, image$, sinks, currentCropper } = setup(t, {}, export$);
    const cropper = currentCropper();
    Object.defineProperties(element.parentNode, {
        offsetWidth: { value: 320 },
        offsetHeight: { value: 240 }
    });
    image$.shamefullySendNext("image.png");
    finishLoading(window, cropper, 320);
    assert.equal(cropper.ready, true);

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

function setupRatioSelection(t) {
    const { window, document, CropperComponent } = setupDOM(t);
    const element = document.querySelector("#cropper-image");
    const image$ = Stream.never();
    const aspectRatio$ = Stream.never();
    const elements$ = Stream.create();
    const { cropper$, dispose } = CropperComponent({
        DOM: { select: () => ({ elements: () => elements$ }) },
        image$,
        props$: Stream.of({ aspectRatio: 1 }),
        aspectRatio$
    });
    let cropper;
    cropper$.addListener({ next: value => (cropper = value) });
    elements$.shamefullySendNext([element]);
    const selectRatio = ratio => aspectRatio$.shamefullySendNext(ratio);
    const loadImage = () => {
        cropper.image.dispatchEvent(new window.Event("load"));
        cropper.sizingImage.width = 320;
        cropper.sizingImage.height = 240;
        cropper.sizingImage.dispatchEvent(new window.Event("load"));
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
        elements$,
        dispose,
        currentCropper: () => cropper,
        selectRatio,
        loadImage,
        ratio
    };
}

test("applies the latest ratio selected while disabled when the replacement is ready", t => {
    const { element, image$, currentCropper, selectRatio, loadImage, ratio, dispose } = setupRatioSelection(t);
    t.after(dispose);
    image$.shamefullySendNext("first.png");
    loadImage();
    assert.equal(ratio(), 1);

    const cropper = currentCropper();
    cropper.disable();
    selectRatio(4 / 3);
    selectRatio(16 / 9);
    cropper.enable();

    image$.shamefullySendNext("second.png");
    loadImage();
    assert.equal(element.getAttribute("src"), "second.png");
    assert.equal(currentCropper(), cropper);
    assert.ok(Math.abs(ratio() - 16 / 9) < 0.001);
});

test("switches the active crop ratio and carries the latest preset over to replacements", t => {
    const {
        document,
        element,
        image$,
        aspectRatio$,
        elements$,
        dispose,
        currentCropper,
        selectRatio,
        loadImage,
        ratio
    } = setupRatioSelection(t);
    const cropper = currentCropper();
    const setAspectRatio = t.mock.method(cropper, "setAspectRatio");
    image$.shamefullySendNext("first.png");
    loadImage();
    assert.equal(ratio(), 1);
    selectRatio(16 / 9);
    assert.ok(Math.abs(ratio() - 16 / 9) < 0.001);

    image$.shamefullySendNext("first.png");
    assert.equal(cropper.ready, true);
    assert.ok(Math.abs(ratio() - 16 / 9) < 0.001);

    image$.shamefullySendNext("second.png");
    loadImage();
    assert.ok(Math.abs(ratio() - 16 / 9) < 0.001);
    assert.equal(setAspectRatio.mock.callCount(), 1);

    image$.shamefullySendNext("superseded.png");
    selectRatio(1);
    image$.shamefullySendNext("latest.png");
    selectRatio(NaN);
    aspectRatio$.shamefullySendComplete();
    assert.equal(setAspectRatio.mock.callCount(), 1);
    loadImage();
    assert.equal(element.getAttribute("src"), "latest.png");
    assert.deepEqual(
        setAspectRatio.mock.calls.map(call => call.arguments),
        [[16 / 9], [NaN]]
    );
    assert.ok(Number.isNaN(cropper.options.aspectRatio));
    cropper.setCropBoxData({ width: 120, height: 60 });
    assert.equal(ratio(), 2);

    const container = element.parentNode;
    element.remove();
    elements$.shamefullySendNext([]);
    const remounted = document.createElement("img");
    container.append(remounted);
    elements$.shamefullySendNext([remounted]);
    assert.equal(remounted.getAttribute("src"), "latest.png");
    loadImage();
    assert.ok(Number.isNaN(currentCropper().options.aspectRatio));

    const removeListener = t.mock.method(remounted, "removeEventListener");
    dispose();
    assert.equal(removeListener.mock.calls[0].arguments[0], "ready");
});

test("requests EXIF metadata for image URLs only when orientation checking is enabled", t => {
    const { window, document, CropperComponent } = setupDOM(t);
    const { XMLHttpRequest } = window;
    const originalXHR = Object.getOwnPropertyDescriptor(globalThis, "XMLHttpRequest");
    Object.defineProperty(globalThis, "XMLHttpRequest", { configurable: true, value: XMLHttpRequest });
    t.after(() => {
        if (originalXHR) Object.defineProperty(globalThis, "XMLHttpRequest", originalXHR);
        else delete globalThis.XMLHttpRequest;
    });
    const open = t.mock.method(XMLHttpRequest.prototype, "open");
    const send = t.mock.method(XMLHttpRequest.prototype, "send", () => {});
    const initial = "https://example.test/initial.jpg";
    const replacement = "https://example.test/replacement.jpg";

    for (const props of [
        {},
        { checkOrientation: undefined },
        { checkOrientation: false },
        { checkOrientation: true }
    ]) {
        open.mock.resetCalls();
        send.mock.resetCalls();
        const element = document.createElement("img");
        element.src = initial;
        document.body.append(element);
        const image$ = Stream.never();
        const sinks = CropperComponent({
            DOM: { select: () => ({ elements: () => Stream.of([element]) }) },
            image$,
            props$: Stream.of(props)
        });
        let cropper;
        sinks.cropper$.addListener({
            next: value => {
                cropper = value;
            }
        });
        image$.shamefullySendNext(replacement);
        image$.shamefullySendNext(replacement);

        const expected = props.checkOrientation
            ? [
                  ["GET", initial, true],
                  ["GET", replacement, true]
              ]
            : [];
        assert.deepEqual(
            open.mock.calls.map(call => call.arguments),
            expected
        );
        assert.equal(send.mock.callCount(), expected.length);
        cropper.destroy();
    }
});

test("times out stalled orientation requests and cancels superseded requests", async t => {
    const { window } = new JSDOM('<div><img id="cropper-image"></div>', {
        pretendToBeVisual: true,
        url: "https://example.test/"
    });
    t.after(() => window.close());
    t.mock.timers.enable({ apis: ["setTimeout"] });

    const requests = [];
    class StalledRequest {
        open(_method, url) {
            this.url = url;
        }

        send() {
            requests.push(this);
        }

        abort() {
            this.onabort?.();
            this.onloadend();
        }
    }

    const { document } = window;
    const { CustomEvent, XMLHttpRequest } = globalThis;
    Object.assign(globalThis, { window, document, CustomEvent: window.CustomEvent, XMLHttpRequest: StalledRequest });
    t.after(() => {
        delete globalThis.window;
        delete globalThis.document;
        Object.assign(globalThis, { CustomEvent, XMLHttpRequest });
    });
    const { CropperComponent } = require("..");
    const element = document.querySelector("#cropper-image");
    const image$ = Stream.never();
    const error = t.mock.fn();
    const { cropper$ } = CropperComponent({
        DOM: { select: () => ({ elements: () => Stream.of([element]) }) },
        image$: image$.startWith("initial.jpg"),
        props$: Stream.of({ checkOrientation: true, error })
    });
    let cropper;
    cropper$.addListener({ next: value => (cropper = value) });
    const ready = t.mock.fn();
    element.addEventListener("ready", ready);

    const finishImageLoad = () => {
        cropper.image.dispatchEvent(new window.Event("load"));
        cropper.sizingImage.width = 320;
        cropper.sizingImage.height = 240;
        cropper.sizingImage.dispatchEvent(new window.Event("load"));
        assert.equal(cropper.ready, true);
        assert.equal(cropper.getImageData().naturalWidth, 320);
    };

    assert.equal(cropper.reloading, true);
    t.mock.timers.tick(2999);
    assert.equal(cropper.ready, false);
    t.mock.timers.tick(1);
    finishImageLoad();
    assert.equal(ready.mock.callCount(), 1);

    image$.shamefullySendNext("superseded.jpg");
    t.mock.timers.tick(1000);
    const superseded = requests.at(-1);
    const abort = t.mock.method(superseded, "abort");
    image$.shamefullySendNext("latest.jpg");
    assert.equal(abort.mock.callCount(), 1);

    t.mock.timers.tick(2000);
    assert.equal(cropper.reloading, true);
    assert.equal(abort.mock.callCount(), 1);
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
    t.mock.timers.tick(3000);
    finishImageLoad();

    assert.equal(ready.mock.callCount(), 2);
    assert.deepEqual(
        [...document.images].map(image => image.getAttribute("src")),
        ["recovered.jpg", "recovered.jpg", "recovered.jpg"]
    );
});
