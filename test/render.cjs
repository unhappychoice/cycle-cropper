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
    try {
        if (window.document.readyState !== "complete") {
            await new Promise(resolve => window.addEventListener("load", resolve, { once: true }));
        }

        const image$ = xs.never();
        const export$ = xs.never();
        const invalid = "data:image/png;base64,invalid";
        const fallback =
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";
        const props$ = xs.of({
            checkOrientation: false,
            error(event) {
                assert.equal(this, event.currentTarget);
                assert.equal(event.type, "error");
                image$.shamefullySendNext(fallback);
            }
        });
        const Cropper = require("cropperjs");
        const { run, dispose, cropper$, exportResult$ } = require("./consumer").setupConsumer({
            image$,
            props$,
            export$
        });
        const { promise, resolve, reject } = Promise.withResolvers();
        const timeout = setTimeout(() => reject(new Error("Timed out waiting for cropper$ to emit a Cropper")), 2000);
        const subscription = cropper$
            .filter(cropper => cropper != null)
            .take(1)
            .subscribe({ next: resolve, error: reject });
        try {
            const stop = run();
            try {
                const cropper = await promise;
                const image = document.querySelector("#app .cropper-container > img");
                assert.ok(image instanceof window.HTMLImageElement);
                assert.match(image.id, /^cropper-image-\d+$/);
                assert.ok(cropper instanceof Cropper);
                assert.strictEqual(cropper.element, image);
                await checkFallback(window, image, image$, invalid, fallback);
                await checkExport(window, export$, exportResult$, fallback);
            } finally {
                stop();
            }
        } finally {
            clearTimeout(timeout);
            subscription.unsubscribe();
            dispose();
        }
    } finally {
        window.close();
    }
}

async function checkFallback(window, image, image$, invalid, fallback) {
    let ready = false;
    image.addEventListener(
        "ready",
        () => {
            ready = true;
        },
        { once: true }
    );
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
    sizingImage.width = sizingImage.height = 100;
    sizingImage.dispatchEvent(new window.Event("load"));
    assert.equal(ready, true);
}

async function checkExport(window, export$, exportResult$, fallback) {
    const blob = new window.Blob(["image"], { type: "image/png" });
    const canvas = window.HTMLCanvasElement.prototype;
    const drawnSources = [];
    canvas.getContext = () => ({
        fillRect() {},
        save() {},
        translate() {},
        rotate() {},
        scale() {},
        restore() {},
        drawImage(source) {
            drawnSources.push(source);
        }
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
        assert.equal(drawnSources.length, 2);
        assert.equal(drawnSources[0].src, fallback);
        assert.ok(drawnSources[1] instanceof window.HTMLCanvasElement);
    } finally {
        subscription.unsubscribe();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
