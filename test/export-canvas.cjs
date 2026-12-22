const assert = require("node:assert/strict");
const { createCanvas, loadImage } = require("@napi-rs/canvas");

function trackExportCanvases(t, window, element, resolveSource) {
    const allocations = [];
    const createElement = window.document.createElement.bind(window.document);
    t.mock.method(window.document, "createElement", (tag, ...args) => {
        if (tag !== "canvas") return createElement(tag, ...args);
        const canvas = createCanvas(300, 150);
        allocations.push(canvas);
        const context = canvas.getContext("2d");
        const drawImage = context.drawImage.bind(context);
        context.drawImage = (image, ...rectangle) => {
            if (allocations.includes(image)) return drawImage(image, ...rectangle);
            assert.equal(image, typeof element === "function" ? element() : element);
            return drawImage(resolveSource(image), ...rectangle);
        };
        canvas.toBlob = (callback, type) => {
            assert.equal(type, "image/png");
            callback(new Blob([canvas.toBuffer(type)], { type }));
        };
        return canvas;
    });
    return allocations;
}

async function decodePixels(input, width, height) {
    const buffer = Buffer.isBuffer(input) ? input : Buffer.from(await input.arrayBuffer());
    const png = await loadImage(buffer);
    assert.deepEqual([png.width, png.height], [width, height]);
    const decoded = createCanvas(width, height).getContext("2d");
    decoded.drawImage(png, 0, 0);
    return decoded.getImageData(0, 0, width, height).data;
}

module.exports = { trackExportCanvases, decodePixels };
