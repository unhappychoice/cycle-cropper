const assert = require("node:assert/strict");
const { test } = require("node:test");
const { JSDOM } = require("jsdom");
const { default: Stream } = require("xstream");
const { mountImage } = require("./image-lifecycle.cjs");

for (const [first, last] of [
    [0, 1],
    [1, 0]
]) {
    test(`keeps a shared preview working when cropper ${first + 1} is disposed first`, t => {
        const { window } = new JSDOM(
            '<div><img></div><div><img></div><div class="preview">Original <button>Preview</button></div>',
            { url: "https://example.test/", pretendToBeVisual: true }
        );
        const { document } = window;
        const { CustomEvent } = globalThis;
        Object.assign(globalThis, { window, document, CustomEvent: window.CustomEvent });
        t.after(() => {
            delete globalThis.window;
            delete globalThis.document;
            globalThis.CustomEvent = CustomEvent;
            window.close();
        });

        const preview = document.querySelector(".preview");
        if (first === 0) preview.setAttribute("style", "width: 100px; height: 80px; overflow: hidden");
        Object.defineProperties(preview, { offsetWidth: { value: 100 }, offsetHeight: { value: 80 } });
        const originalStyle = preview.getAttribute("style");
        const originalChildren = Array.from(preview.childNodes);
        const { CropperComponent } = require("..");
        const mounted = Array.from(document.querySelectorAll("img")).map((element, index) => {
            const sinks = CropperComponent({
                DOM: {},
                image$: Stream.of(`/image-${index}.png`),
                props$: Stream.of({ preview: ".preview", checkOrientation: false })
            });
            mountImage(sinks, element);
            const { cropper } = element;
            cropper.image.dispatchEvent(new window.Event("load"));
            cropper.sizingImage.width = 320;
            cropper.sizingImage.height = 240;
            cropper.sizingImage.dispatchEvent(new window.Event("load"));
            assert.equal(cropper.ready, true);
            return { cropper, sinks, image: preview.firstElementChild };
        });

        const visibleImage = mounted[1].image;
        assert.equal(visibleImage.src, "https://example.test/image-1.png");
        const visibleTransform = visibleImage.style.transform;
        moveCropBox(mounted[0].cropper);
        mounted[0].cropper.replace("/updated.png", true);
        assert.equal(visibleImage.style.transform, visibleTransform);
        assert.equal(visibleImage.src, "https://example.test/image-1.png");

        assert.doesNotThrow(() => mounted[first].sinks.dispose());
        const remaining = mounted[last];
        assert.equal(preview.firstElementChild, remaining.image);
        assert.equal(
            remaining.image.src,
            last === 0 ? "https://example.test/updated.png" : "https://example.test/image-1.png"
        );
        const remainingTransform = remaining.image.style.transform;
        moveCropBox(remaining.cropper);
        assert.notEqual(remaining.image.style.transform, remainingTransform);

        assert.doesNotThrow(() => remaining.sinks.dispose());
        assert.equal(preview.getAttribute("style"), originalStyle);
        assert.equal(preview.childNodes.length, originalChildren.length);
        originalChildren.forEach((node, index) => assert.equal(preview.childNodes[index], node));
    });
}

function moveCropBox(cropper) {
    const { left } = cropper.getCropBoxData();
    cropper.setCropBoxData({ left: left - 5 });
}
