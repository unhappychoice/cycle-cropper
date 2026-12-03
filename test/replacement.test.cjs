const assert = require("node:assert/strict");
const { setTimeout } = require("node:timers/promises");
const { test } = require("node:test");
const { JSDOM } = require("jsdom");
const { default: Stream } = require("xstream");

function mount(t, props) {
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

function finishLoading(window, cropper, width) {
    cropper.image.dispatchEvent(new window.Event("load"));
    const sizingImage = cropper.sizingImage;
    sizingImage.width = width;
    sizingImage.height = 240;
    sizingImage.dispatchEvent(new window.Event("load"));
}
