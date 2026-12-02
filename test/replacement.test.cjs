const assert = require("node:assert/strict");
const { test } = require("node:test");
const { JSDOM } = require("jsdom");
const { default: Stream } = require("xstream");

const setup = t => {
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
    require.extensions[".css"] = () => {};
    const { CropperComponent } = require("..");
    delete require.extensions[".css"];

    const element = document.querySelector("#cropper-image");
    const image$ = Stream.never();
    const elements$ = Stream.create();
    const sinks = CropperComponent({
        DOM: { select: () => ({ elements: () => elements$ }) },
        image$,
        props$: Stream.of({ checkOrientation: false, autoCrop: false })
    });
    let cropper;
    sinks.cropper$.addListener({
        next: value => {
            cropper = value;
        }
    });
    elements$.shamefullySendNext([element]);
    return { window, document, element, elements$, image$, currentCropper: () => cropper };
};

test("removes canceled sizing images and clones and readies the latest replacement", t => {
    const { window, document, element, image$, currentCropper } = setup(t);
    const cropper = currentCropper();
    const ready = t.mock.fn();
    element.addEventListener("ready", ready);
    image$.shamefullySendNext("first.png");

    for (const nextImage of ["second.png", "latest.png"]) {
        const clone = cropper.image;
        clone.dispatchEvent(new window.Event("load"));
        const sizingImage = cropper.sizingImage;
        assert.equal(clone.parentNode, element.parentNode);
        assert.equal(sizingImage.parentNode, document.body);

        image$.shamefullySendNext("");
        assert.ok(sizingImage.isConnected);
        image$.shamefullySendNext(nextImage);
        assert.equal(clone.isConnected, false);
        assert.equal(sizingImage.isConnected, false);
        sizingImage.dispatchEvent(new window.Event("load"));
        assert.equal(ready.mock.callCount(), 0);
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

test("removes pending sizing images when the cropper is remounted", t => {
    const { window, document, element, elements$, image$, currentCropper } = setup(t);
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
    assert.equal(currentCropper(), undefined);
    assert.equal(clone.isConnected, false);
    assert.equal(sizingImage.isConnected, false);
    sizingImage.dispatchEvent(new window.Event("load"));
    assert.equal(oldReady.mock.callCount(), 0);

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
