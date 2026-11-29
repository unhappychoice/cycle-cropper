const assert = require("node:assert/strict");
const { test } = require("node:test");
const Stream = require("xstream").default;

const cropperPath = require.resolve("cropperjs");
const cssPath = require.resolve("cropperjs/dist/cropper.css");
require.cache[cropperPath] = {
    exports: class {
        constructor(element) {
            this.initialImage = element.src;
            this.replacements = [];
        }

        replace(image) {
            this.replacements.push(image);
        }
    }
};
require.cache[cssPath] = { exports: {} };

const { CropperComponent } = require("../dist/component");

const firstImage = "https://example.com/first.png";
const latestImage = "https://example.com/latest.png";

test("uses a one-shot URL emitted before the image element mounts", () => {
    const cropper = mountCropper(Stream.of(firstImage));

    assert.equal(cropper.initialImage, firstImage);
    assert.deepEqual(cropper.replacements, []);
});

test("uses the latest of several URLs emitted before mount", () => {
    const cropper = mountCropper(Stream.of(firstImage, latestImage));

    assert.equal(cropper.initialImage, latestImage);
    assert.deepEqual(cropper.replacements, []);
});

test("replaces the image for URLs emitted after initialization", () => {
    const image$ = Stream.create();
    const cropper = mountCropper(image$);

    image$.shamefullySendNext(latestImage);

    assert.deepEqual(cropper.replacements, [latestImage]);
    image$.shamefullySendComplete();
});

function mountCropper(image$) {
    const element$ = Stream.create();
    const DOM = {
        select(selector) {
            assert.equal(selector, "#cropper-image");
            return { element: () => element$ };
        }
    };
    const sinks = CropperComponent({ DOM, image$, props$: Stream.of({}) });

    let cropper;
    sinks.cropper$.addListener({ next: value => { cropper = value; } });
    assert.equal(cropper, undefined);

    sinks.DOM.addListener({
        next: vnode => {
            assert.equal(vnode.children[0].sel, "img#cropper-image");
            element$.shamefullySendNext({});
        }
    });
    assert.ok(cropper);
    return cropper;
}
