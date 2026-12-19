const { createCanvas } = require("@napi-rs/canvas");

function trackExportCanvases(t, window, element, source) {
    const allocations = [];
    const createElement = window.document.createElement.bind(window.document);
    t.mock.method(window.document, "createElement", (tag, ...args) => {
        if (tag !== "canvas") return createElement(tag, ...args);
        const canvas = createCanvas(300, 150);
        allocations.push(canvas);
        const context = canvas.getContext("2d");
        const drawImage = context.drawImage.bind(context);
        context.drawImage = (image, ...rectangle) => drawImage(image === element ? source : image, ...rectangle);
        canvas.toBlob = (callback, type) => callback(new Blob([canvas.toBuffer(type)], { type }));
        return canvas;
    });
    return allocations;
}

module.exports = { trackExportCanvases };
