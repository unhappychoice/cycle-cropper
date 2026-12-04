const assert = require("node:assert/strict");
const { setTimeout } = require("node:timers/promises");
const { test } = require("node:test");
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

function mount(t, props) {
    const { window, document, CropperComponent } = setupDOM(t);
    const element = document.querySelector("#cropper-image");
    const image$ = Stream.never();
    const sinks = CropperComponent({
        DOM: { select: () => ({ element: () => Stream.of(element) }) },
        image$,
        props$: Stream.of({ checkOrientation: false, ...props })
    });
    let cropper;
    sinks.cropper$.addListener({
        next: value => {
            cropper = value;
        }
    });
    return { window, element, image$, sinks, cropper };
}

test("removes canceled sizing images and clones and readies the latest replacement", t => {
    const { window, element, image$, cropper } = mount(t, { autoCrop: false });
    const { document } = window;
    const ready = t.mock.fn();
    element.addEventListener("ready", ready);
    image$.shamefullySendNext("first.png");

    const malformedJpeg = "data:image/jpeg;base64,A";
    for (const nextImage of ["second.png", malformedJpeg, "latest.png"]) {
        const clone = cropper.image;
        clone.dispatchEvent(new window.Event("load"));
        const sizingImage = cropper.sizingImage;
        assert.equal(clone.parentNode, element.parentNode);
        assert.equal(sizingImage.parentNode, document.body);

        image$.shamefullySendNext("");
        assert.ok(sizingImage.isConnected);
        cropper.options.checkOrientation = nextImage === malformedJpeg;
        assert.doesNotThrow(() => image$.shamefullySendNext(nextImage));
        assert.equal(clone.isConnected, false);
        assert.equal(sizingImage.isConnected, false);
        sizingImage.dispatchEvent(new window.Event("load"));
        assert.equal(ready.mock.callCount(), 0);

        if (nextImage === malformedJpeg) {
            cropper.options.checkOrientation = false;
            image$.shamefullySendNext("recovery.png");
        }
    }

    finishLoading(window, cropper, 320);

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
    const { window, element, image$, sinks, cropper } = mount(t, {
        autoCrop: true,
        autoCropArea: 1,
        ready() {
            readyImages.push([element.getAttribute("src"), cropper.getCroppedCanvas()?.width]);
        }
    });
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
    finishLoading(window, cropper, 320);
    assert.deepEqual(readyImages, [["first.png", 320]]);

    await setTimeout(0);
    assert.equal(element.getAttribute("src"), "second.png");
    assert.deepEqual(readyImages, [["first.png", 320]]);
    finishLoading(window, cropper, 640);
    await setTimeout(0);
    assert.deepEqual(readyImages, [
        ["first.png", 320],
        ["second.png", 640]
    ]);
});

test("discards a crop-triggered replacement when disposed before it runs", async t => {
    const { window, element, image$, sinks, cropper } = mount(t, { autoCrop: true });
    sinks.crop$.take(1).addListener({
        next: () => image$.shamefullySendNext("second.png")
    });

    image$.shamefullySendNext("first.png");
    finishLoading(window, cropper, 320);
    image$.shamefullySendNext("third.png");
    assert.equal(element.getAttribute("src"), "first.png");
    sinks.dispose();
    await setTimeout(0);

    assert.equal(element.getAttribute("src"), "first.png");
    assert.equal(cropper.ready, true);
});

function finishLoading(window, cropper, width) {
    cropper.image.dispatchEvent(new window.Event("load"));
    const sizingImage = cropper.sizingImage;
    sizingImage.width = width;
    sizingImage.height = 240;
    sizingImage.dispatchEvent(new window.Event("load"));
}

test("switches the active crop ratio and carries the latest preset over to replacements", t => {
    const { window, document, CropperComponent } = setupDOM(t);
    const element = document.querySelector("#cropper-image");
    const image$ = Stream.never();
    const aspectRatio$ = Stream.never();
    const { cropper$ } = CropperComponent({
        DOM: { select: () => ({ element: () => Stream.of(element) }) },
        image$,
        props$: Stream.of({ aspectRatio: 1 }),
        aspectRatio$
    });
    let cropper;
    cropper$.addListener({ next: value => (cropper = value) });
    const setAspectRatio = t.mock.method(cropper, "setAspectRatio");
    const selectRatio = ratio => aspectRatio$.shamefullySendNext(ratio);
    const loadImage = () => {
        finishLoading(window, cropper, 320);
        assert.equal(cropper.ready, true);
    };

    image$.shamefullySendNext("first.png");
    loadImage();
    const ratio = () => {
        const { width, height } = cropper.getCropBoxData();
        return width / height;
    };
    assert.equal(ratio(), 1);
    selectRatio(16 / 9);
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
            DOM: { select: () => ({ element: () => Stream.of(element) }) },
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

test("times out stalled orientation requests and cancels superseded requests", t => {
    const { window } = new JSDOM('<div><img id="cropper-image" src="initial.jpg"></div>', {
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
    const { cropper$ } = CropperComponent({
        DOM: { select: () => ({ element: () => Stream.of(element) }) },
        image$,
        props$: Stream.of({ checkOrientation: true })
    });
    let cropper;
    cropper$.addListener({ next: value => (cropper = value) });
    const ready = t.mock.fn();
    element.addEventListener("ready", ready);

    const finishImageLoad = () => {
        finishLoading(window, cropper, 320);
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
    finishImageLoad();

    assert.equal(ready.mock.callCount(), 2);
    assert.deepEqual(
        [...document.images].map(image => image.getAttribute("src")),
        ["latest.jpg", "latest.jpg", "latest.jpg"]
    );
});
