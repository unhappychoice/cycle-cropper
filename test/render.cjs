const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");
const { default: xs } = require("xstream");

async function main() {
    const { window } = new JSDOM('<div id="app"></div>', { pretendToBeVisual: true });
    Object.assign(globalThis, {
        window,
        document: window.document,
        Element: window.Element,
        CustomEvent: window.CustomEvent,
        MutationObserver: window.MutationObserver
    });
    // Node does not load CSS. A browser build handles the package's stylesheet import.
    require.extensions[".css"] = () => {};
    await new Promise(resolve => window.addEventListener("load", resolve, { once: true }));

    try {
        const image$ = xs.never();
        const export$ = xs.never();
        const invalid = "data:image/png;base64,invalid";
        const fallback = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";
        const props$ = xs.of({
            autoCrop: false,
            checkOrientation: false,
            error(event) {
                assert.equal(this, event.currentTarget);
                assert.equal(event.type, "error");
                image$.shamefullySendNext(fallback);
            }
        });
        const { run, exportResult$ } = require("./consumer").render({ image$, props$, export$ });
        const dispose = run();
        try {
            await new Promise(resolve => setImmediate(resolve));
            const image = document.querySelector("#app .cropper-container > #cropper-image");
            assert.ok(image instanceof window.HTMLImageElement);
            await checkFallback(window, image, image$, invalid, fallback);
            await checkExport(window, export$, exportResult$, fallback);
        } finally {
            dispose();
        }
    } finally {
        window.close();
    }
}

async function checkFallback(window, image, image$, invalid, fallback) {
    let ready = false;
    image.addEventListener("ready", () => { ready = true; }, { once: true });
    image$.shamefullySendNext(invalid);
    const failed = image.nextElementSibling;
    assert.equal(failed.src, invalid);
    failed.dispatchEvent(new window.Event("error"));
    await Promise.resolve();

    // Simulate image decoding at the DOM boundary. Cropper owns the load and sizing handlers.
    const replacement = image.nextElementSibling;
    assert.equal(replacement?.src, fallback);
    replacement.dispatchEvent(new window.Event("load"));
    const sizingImage = document.body.lastElementChild;
    sizingImage.width = sizingImage.height = 1;
    sizingImage.dispatchEvent(new window.Event("load"));
    assert.equal(ready, true);
}

async function checkExport(window, export$, exportResult$, fallback) {
    const blob = new window.Blob(["image"], { type: "image/png" });
    const canvas = window.HTMLCanvasElement.prototype;
    canvas.getContext = () => ({
        fillRect() {}, save() {}, translate() {}, rotate() {}, scale() {}, restore() {},
        drawImage(image) { assert.equal(image.src, fallback); }
    });
    canvas.toBlob = (callback, type) => {
        assert.equal(type, "image/png");
        callback(blob);
    };
    const results = [];
    const subscription = exportResult$.subscribe({ next: result => results.push(result) });
    try {
        export$.shamefullySendNext(null);
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(results, [{ ok: true, blob }]);
    } finally {
        subscription.unsubscribe();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
