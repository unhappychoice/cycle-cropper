const assert = require("node:assert/strict");
const { test } = require("node:test");
const { attachPreviews } = require("../dist/cropper-preview");
const { JSDOM } = require("jsdom");
const { installDOMGlobals } = require("./dom-globals.cjs");
const { default: Stream } = require("xstream");
const { finishLoading, mountImage } = require("./image-lifecycle.cjs");

for (const rebuild of [false, true]) {
    const scenario = rebuild ? "a selector stops matching on rebuild" : "no preview is configured";
    test(`skips external attachments when ${scenario}`, t => {
        const { window } = new JSDOM('<div><img></div><div class="preview">Original</div>', {
            url: "https://example.test/",
            pretendToBeVisual: true
        });
        installDOMGlobals(t, window, "CustomEvent");
        const { CropperComponent } = require("..");
        const sinks = CropperComponent({
            DOM: {},
            image$: Stream.of("/image.png"),
            props$: Stream.of({ checkOrientation: false, ...(rebuild && { preview: ".preview" }) })
        });
        t.after(() => sinks.dispose());
        const element = window.document.querySelector("img");
        mountImage(sinks, element);
        const { cropper } = element;
        if (rebuild) {
            const target = window.document.querySelector(".preview");
            finishLoading(cropper, 320, 240);
            assert.deepEqual(cropper.previews, [target]);
            target.classList.remove("preview");
            cropper.replace("/next.png");
            assert.equal(target.textContent, "Original");
        }

        const getter = t.mock.getter(window.HTMLImageElement.prototype, "src");
        finishLoading(cropper, 320, 240);
        const image = cropper.viewBox.querySelector("img");
        assert.equal(
            getter.mock.calls.some(call => call.this === image),
            false
        );
        assert.equal(cropper.previewHandle, undefined);
        assert.deepEqual(cropper.previews, []);
        assert.equal(image.getAttribute("src"), cropper.url);
        const transform = image.style.transform;
        moveCropBox(cropper);
        assert.notEqual(image.style.transform, transform);
    });
}

function mountPreview(element, index) {
    const { CropperComponent } = require("..");
    const sinks = CropperComponent({
        DOM: {},
        image$: Stream.of(`/image-${index}.png`),
        props$: Stream.of({ preview: ".preview", checkOrientation: false })
    });
    mountImage(sinks, element);
    const { cropper } = element;
    finishLoading(cropper, 320, 240);
    return { cropper, sinks };
}

for (const shared of [false, true]) {
    const scenario = shared ? "when a shared preview resumes" : "in the active preview";
    test(`hides a cleared selection ${scenario} until a new crop is drawn`, t => {
        const { window } = new JSDOM('<div><img></div><div><img></div><div class="preview">Original</div>', {
            url: "https://example.test/",
            pretendToBeVisual: true
        });
        installDOMGlobals(t, window, "CustomEvent");
        const preview = window.document.querySelector(".preview");
        Object.defineProperties(preview, { offsetWidth: { value: 100 }, offsetHeight: { value: 80 } });
        const original = preview.firstChild;
        const [first, second] = window.document.querySelectorAll("img");
        const { cropper, sinks } = mountPreview(first, 0);
        cropper.setData({ x: 70, y: 50, width: 120, height: 100 });
        const image = preview.firstChild;
        assert.equal(image.style.display, "block");
        assert.equal(preview.style.width, "96px");

        const other = shared && mountPreview(second, 1);
        const active = preview.firstChild;
        cropper.clear();
        if (other) {
            assert.equal(preview.firstChild, active);
            assert.equal(active.style.display, "block");
            other.sinks.dispose();
        }
        assert.equal(preview.firstChild, image);
        assert.equal(image.style.display, "none");
        cropper.replace("/b.png", true);
        assert.equal(image.src, "https://example.test/b.png");
        assert.equal(image.style.display, "none");

        cropper.crop();
        assert.equal(image.style.display, "block");
        cropper.setData({ x: 20, y: 30, width: 200, height: 100 });
        assert.equal(preview.style.width, "100px");
        assert.equal(preview.style.height, "50px");
        assert.match(image.style.transform, /translateX\(-10px\) translateY\(-15px\)/);
        sinks.dispose();
        assert.equal(preview.firstChild, original);
        assert.equal(preview.getAttribute("style"), null);
    });
}

for (const [first, last, disabled] of [
    [0, 1],
    [1, 0],
    [1, 0, true]
]) {
    const scenario = disabled ? "the covered cropper is re-enabled" : `cropper ${first + 1} is disposed first`;
    test(`keeps a shared preview working when ${scenario}`, t => {
        const { window } = new JSDOM(
            '<div><img></div><div><img></div><div class="preview">Original <button>Preview</button></div>',
            { url: "https://example.test/", pretendToBeVisual: true }
        );
        const { document } = window;
        installDOMGlobals(t, window, "CustomEvent");

        const preview = document.querySelector(".preview");
        if (first === 0) preview.setAttribute("style", "width: 100px; height: 80px; overflow: hidden");
        Object.defineProperties(preview, { offsetWidth: { value: 100 }, offsetHeight: { value: 80 } });
        const originalStyle = preview.getAttribute("style");
        const originalChildren = Array.from(preview.childNodes);
        const mounted = Array.from(document.querySelectorAll("img")).map((element, index) => {
            const { cropper, sinks } = mountPreview(element, index);
            assert.equal(cropper.ready, true);
            assert.deepEqual(cropper.previews, [preview]);
            return { cropper, sinks, image: preview.firstElementChild, previews: cropper.previews };
        });

        const visibleImage = mounted[1].image;
        assert.equal(visibleImage.src, "https://example.test/image-1.png");
        const visibleTransform = visibleImage.style.transform;
        const covered = mounted[0].cropper;
        const hiddenPreviews = covered.previews;
        assert.deepEqual(hiddenPreviews, []);
        moveCropBox(covered);
        moveCropBox(covered);
        assert.equal(covered.previews, hiddenPreviews);
        covered.element.referrerPolicy = "no-referrer";
        window.history.replaceState(null, "", "/one/");
        covered.replace("updated.png", true);
        window.history.replaceState(null, "", "/two/");
        assert.equal(visibleImage.style.transform, visibleTransform);
        assert.equal(visibleImage.src, "https://example.test/image-1.png");

        const restoredPolicies = [];
        const { set } = Object.getOwnPropertyDescriptor(window.HTMLImageElement.prototype, "src");
        t.mock.setter(window.HTMLImageElement.prototype, "src", function (url) {
            if (this === mounted[0].image) restoredPolicies.push(this.referrerPolicy);
            set.call(this, url);
        });
        if (disabled) {
            covered.setCropBoxData({ width: 100, height: 75 });
            covered.disable();
        }
        assert.doesNotThrow(() => mounted[first].sinks.dispose());
        assert.deepEqual(restoredPolicies, last === 0 ? ["no-referrer"] : []);
        assert.deepEqual(mounted[first].cropper.previews, []);
        const remaining = mounted[last];
        const previews = remaining.cropper.previews;
        assert.deepEqual(previews, [preview]);
        if (last === 1) assert.equal(previews, remaining.previews);
        assert.equal(preview.firstElementChild, remaining.image);
        assert.equal(
            remaining.image.src,
            last === 0 ? "https://example.test/one/updated.png" : "https://example.test/image-1.png"
        );
        if (disabled) {
            covered.enable();
            // The crop box fits the preview at 1:1 scale.
            assert.equal(remaining.image.style.transform, covered.viewBoxImage.style.transform);
        }
        const remainingTransform = remaining.image.style.transform;
        moveCropBox(remaining.cropper);
        assert.equal(remaining.cropper.previews, previews);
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

test("restores an unchanged shared preview without assigning its source again", t => {
    const { document } = new JSDOM("<div></div>", { url: "https://example.test/" }).window;
    const preview = document.querySelector("div");
    const first = attach(preview, 0);
    const image = preview.firstChild;
    const setter = t.mock.setter(image, "src");

    attach(preview, 1).release();
    assert.equal(preview.firstChild, image);
    assert.equal(setter.mock.callCount(), 0);
    first.release();
});

test("refreshes a covered preview only once when just the referrer policy changes", t => {
    const { document } = new JSDOM("<div></div>", { url: "https://example.test/" }).window;
    const preview = document.querySelector("div");
    const first = attach(preview, 0);
    const image = preview.firstChild;
    const setter = t.mock.setter(image, "src");
    const second = attach(preview, 1);

    first.prepareReplacement(image.src, "no-referrer");
    assert.equal(setter.mock.callCount(), 0);
    second.release();
    assert.equal(image.referrerPolicy, "no-referrer");
    assert.equal(setter.mock.callCount(), 1);
    attach(preview, 2).release();
    assert.equal(setter.mock.callCount(), 1);
    first.release();
});

test("releasing a covered attachment twice leaves the active preview intact", () => {
    const { document } = new JSDOM('<div style="width: 100px"><button>Original</button></div>').window;
    const preview = document.querySelector("div");
    const original = preview.firstChild;
    const covered = attach(preview, 0);
    const visible = attach(preview, 1);
    const active = visible.active;
    const image = preview.firstChild;

    covered.release();
    covered.release();
    assert.deepEqual(covered.active, []);
    assert.equal(visible.active, active);
    assert.deepEqual(active, [preview]);
    assert.equal(preview.firstChild, image);

    visible.release();
    visible.release();
    assert.deepEqual(visible.active, []);
    assert.equal(preview.firstChild, original);
    assert.equal(preview.getAttribute("style"), "width: 100px");
    assert.equal(preview.cropperPreview, undefined);
});

function attach(preview, index) {
    const image = preview.ownerDocument.createElement("img");
    image.src = `/image-${index}.png`;
    return attachPreviews([preview], { viewBoxImage: { src: image.src }, preview() {} }, () => image);
}

test("removes active owners in reverse mount order without searching the preview stack", t => {
    const { document } = new JSDOM("<div>Original</div>").window;
    const preview = document.querySelector("div");
    const handles = Array.from({ length: 10 }, (_, index) => attach(preview, index));

    const original = Array.prototype.findIndex;
    const findIndex = t.mock.fn(original);
    try {
        Array.prototype.findIndex = findIndex;
        handles.reverse().forEach(handle => handle.release());
    } finally {
        Array.prototype.findIndex = original;
    }
    assert.equal(findIndex.mock.callCount(), 0);
    assert.equal(preview.textContent, "Original");
});

test("removes covered owners without searching or shifting attachments", t => {
    const { document } = new JSDOM('<div style="width: 100px"><button>Original</button></div>').window;
    const preview = document.querySelector("div");
    const original = preview.firstChild;
    const covered = Array.from({ length: 10 }, (_, index) => attach(preview, index)).reverse();
    const visible = attach(preview, covered.length);
    const active = visible.active;
    const image = preview.firstChild;
    preview.setAttribute("style", "width: 50px");

    const { findIndex, splice } = Array.prototype;
    const search = t.mock.fn(findIndex);
    const remove = t.mock.fn(splice);
    try {
        Array.prototype.findIndex = search;
        Array.prototype.splice = remove;
        covered.forEach(handle => {
            handle.release();
            assert.equal(visible.active, active);
            assert.equal(preview.firstChild, image);
            assert.equal(preview.getAttribute("style"), "width: 50px");
        });
    } finally {
        Array.prototype.splice = splice;
        Array.prototype.findIndex = findIndex;
    }
    assert.equal(search.mock.callCount(), 0);
    assert.equal(remove.mock.callCount(), 0);

    visible.release();
    assert.equal(preview.firstChild, original);
    assert.equal(preview.getAttribute("style"), "width: 100px");
    assert.equal(preview.cropperPreview, undefined);
});

test("resumes the nearest remaining owner after removing middle attachments", () => {
    const { document } = new JSDOM("<div>Original</div>").window;
    const preview = document.querySelector("div");
    const first = attach(preview, 0);
    const image = preview.firstChild;
    preview.setAttribute("style", "width: 75px");
    const second = attach(preview, 1);
    const third = attach(preview, 2);
    const visible = attach(preview, 3);
    assert.deepEqual(first.active, []);

    second.release();
    third.release();
    visible.release();
    assert.deepEqual(first.active, [preview]);
    assert.equal(preview.firstChild, image);
    assert.equal(preview.getAttribute("style"), "width: 75px");

    first.release();
    assert.equal(preview.textContent, "Original");
    assert.equal(preview.getAttribute("style"), null);
});
