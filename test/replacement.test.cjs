const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setImmediate } = require("node:timers/promises");
const { JSDOM } = require("jsdom");
const { default: Stream } = require("xstream");

function mountCropper(t, export$) {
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
        export$,
        props$: Stream.of({ checkOrientation: false, autoCrop: false })
    });
    let cropper;
    sinks.cropper$.addListener({
        next: value => {
            cropper = value;
        }
    });
    return { window, document, element, image$, sinks, cropper };
}

test("removes canceled sizing images and clones and readies the latest replacement", t => {
    const { window, document, element, image$, cropper } = mountCropper(t);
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

    cropper.image.dispatchEvent(new window.Event("load"));
    const sizingImage = cropper.sizingImage;
    sizingImage.width = 320;
    sizingImage.height = 240;
    sizingImage.dispatchEvent(new window.Event("load"));

    assert.equal(ready.mock.callCount(), 1);
    assert.equal(cropper.ready, true);
    assert.equal(cropper.getImageData().naturalWidth, 320);
    assert.deepEqual(
        [...document.images].map(image => image.getAttribute("src")),
        ["latest.png", "latest.png", "latest.png"]
    );
});

test("exports only a positive crop and rejects saves before selection and after clear", async t => {
    const export$ = Stream.never();
    const { window, element, image$, sinks, cropper } = mountCropper(t, export$);
    Object.defineProperties(element.parentNode, {
        offsetWidth: { value: 320 },
        offsetHeight: { value: 240 }
    });
    image$.shamefullySendNext("image.png");
    cropper.image.dispatchEvent(new window.Event("load"));
    cropper.sizingImage.width = 320;
    cropper.sizingImage.height = 240;
    cropper.sizingImage.dispatchEvent(new window.Event("load"));
    assert.equal(cropper.ready, true);

    const drawImage = t.mock.fn();
    const noop = () => {};
    t.mock.method(window.HTMLCanvasElement.prototype, "getContext", () => ({
        drawImage,
        fillRect: noop,
        save: noop,
        translate: noop,
        rotate: noop,
        scale: noop,
        restore: noop
    }));
    const blob = new Blob(["crop"], { type: "image/png" });
    const toBlob = t.mock.method(window.HTMLCanvasElement.prototype, "toBlob", function (callback, type) {
        assert.equal(type, "image/png");
        assert.equal(this.width, 80);
        assert.equal(this.height, 60);
        callback(blob);
    });
    const getCanvas = t.mock.method(cropper, "getCroppedCanvas");
    const results = [];
    sinks.exportResult$.addListener({ next: result => results.push(result) });

    export$.shamefullySendNext(null);
    cropper.crop().setCropBoxData({ left: 20, top: 30, width: 0, height: 60 });
    export$.shamefullySendNext(null);
    cropper.setCropBoxData({ width: 80, height: 0 });
    export$.shamefullySendNext(null);
    assert.equal(getCanvas.mock.callCount(), 0);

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
    assert.equal(getCanvas.mock.callCount(), 1);
    assert.equal(toBlob.mock.callCount(), 1);
    assert.equal(drawImage.mock.callCount(), 2);
    assert.deepEqual(drawImage.mock.calls[1].arguments.slice(1), [20, 30, 80, 60, 0, 0, 80, 60]);
});
