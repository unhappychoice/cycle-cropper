const assert = require("node:assert/strict");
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

test("cleans up failed and canceled sizing attempts and readies the latest replacement", t => {
    const { window, document, CropperComponent } = setupDOM(t);
    const element = document.querySelector("#cropper-image");
    const image$ = Stream.never();
    const error = t.mock.fn();
    const sinks = CropperComponent({
        DOM: { select: () => ({ element: () => Stream.of(element) }) },
        image$,
        props$: Stream.of({ checkOrientation: false, autoCrop: false, error })
    });
    let cropper;
    sinks.cropper$.addListener({
        next: value => {
            cropper = value;
        }
    });
    const ready = t.mock.fn();
    element.addEventListener("ready", ready);

    image$.shamefullySendNext("first.png");

    const malformedJpeg = "data:image/jpeg;base64,A";
    for (const nextImage of ["second.png", malformedJpeg, "failed.png"]) {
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
        sizingImage.dispatchEvent(new window.Event("error"));
        assert.equal(error.mock.callCount(), 0);
        assert.equal(ready.mock.callCount(), 0);

        if (nextImage === malformedJpeg) {
            cropper.options.checkOrientation = false;
            image$.shamefullySendNext("recovery.png");
        }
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
