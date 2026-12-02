const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");

async function main() {
    const { window } = new JSDOM('<div id="app"></div>', { pretendToBeVisual: true });
    Object.assign(globalThis, {
        window,
        document: window.document,
        Element: window.Element,
        MutationObserver: window.MutationObserver
    });
    // Node does not load CSS. A browser build handles the package's stylesheet import.
    require.extensions[".css"] = () => {};
    try {
        if (window.document.readyState !== "complete") {
            await new Promise(resolve => window.addEventListener("load", resolve, { once: true }));
        }

        const Cropper = require("cropperjs");
        const { run, dispose, cropper$ } = require("./consumer").setupConsumer();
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

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
