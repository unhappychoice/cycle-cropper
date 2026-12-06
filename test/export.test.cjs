const assert = require("node:assert/strict");
const { test } = require("node:test");
const { mountImage } = require("./image-lifecycle.cjs");
const { setImmediate } = require("node:timers/promises");
const { JSDOM } = require("jsdom");
const { default: Stream } = require("xstream");

test("exports at the default crop dimensions using Cropper.js", async t => {
    const { window } = new JSDOM("<img>", { pretendToBeVisual: true });
    t.after(() => window.close());
    const { document } = window;
    Object.assign(globalThis, { window, document });
    t.after(() => {
        delete globalThis.window;
        delete globalThis.document;
    });

    const canvas = window.HTMLCanvasElement.prototype;
    const noop = () => {};
    t.mock.method(canvas, "getContext", () => ({
        fillRect: noop,
        save: noop,
        translate: noop,
        rotate: noop,
        scale: noop,
        drawImage: noop,
        restore: noop
    }));
    const blob = new Blob(["crop"], { type: "image/png" });
    const encoded = [];
    t.mock.method(canvas, "toBlob", function (callback, type) {
        encoded.push([this.width, this.height, type]);
        callback(blob);
    });

    const { CropperComponent } = require("..");
    const element = document.querySelector("img");
    const export$ = Stream.never();
    const sinks = CropperComponent({
        DOM: {},
        image$: Stream.never(),
        props$: Stream.of(null),
        export$
    });
    sinks.cropper$.addListener({
        next(cropper) {
            Object.assign(cropper, {
                ready: true,
                sized: true,
                cropped: true,
                image: element,
                imageData: { width: 160, naturalWidth: 320, naturalHeight: 240, aspectRatio: 4 / 3 },
                canvasData: { left: 0, top: 0, naturalWidth: 320, naturalHeight: 240, aspectRatio: 4 / 3 },
                cropBoxData: { left: 10, top: 20, width: 50, height: 30 }
            });
        }
    });
    mountImage(sinks, element);
    const results = [];
    sinks.exportResult$.addListener({ next: result => results.push(result) });

    export$.shamefullySendNext(null);
    await setImmediate();
    assert.deepEqual(encoded, [[100, 60, "image/png"]]);
    assert.deepEqual(results, [{ ok: true, blob }]);
});
