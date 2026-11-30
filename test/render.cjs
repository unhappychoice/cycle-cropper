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
    await new Promise(resolve => window.addEventListener("load", resolve, { once: true }));

    try {
        const dispose = require("./consumer").render();
        try {
            await new Promise(resolve => setImmediate(resolve));
            const image = document.querySelector("#app .cropper-container > img");
            assert.ok(image instanceof window.HTMLImageElement);
            assert.match(image.id, /^cropper-image-\d+$/);
        } finally {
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
