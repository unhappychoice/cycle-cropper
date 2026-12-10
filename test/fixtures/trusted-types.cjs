const { div, makeDOMDriver } = require("@cycle/dom");
const { run } = require("@cycle/run");
const { CropperComponent } = require("../../dist");
const { default: Stream } = require("xstream");

const image = color =>
    `data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="${color}"/></svg>`
    )}`;

window.mountCropper = preview => {
    const image$ = Stream.never();
    const export$ = Stream.never();
    const original = document.querySelector("#preview button");
    const originalStyle = original.parentElement.getAttribute("style");
    let clicks = 0;
    original.addEventListener("click", () => clicks++);
    let readyCount = 0;
    let result;
    let sinks;
    const dispose = run(
        ({ DOM }) => {
            sinks = CropperComponent({
                DOM,
                image$: image$.startWith(image("red")),
                props$: Stream.of({ preview, ready: () => readyCount++ }),
                export$
            });
            return { DOM: sinks.DOM.map(cropper => div([cropper])) };
        },
        { DOM: makeDOMDriver("#app") }
    );
    const subscription = sinks.exportResult$.subscribe({ next: value => (result = value) });

    window.cropperTest = {
        readyCount: () => readyCount,
        exportPNG: () => export$.shamefullySendNext(null),
        result: () => result,
        replace: () => image$.shamefullySendNext(image("blue")),
        replacementVisible: () => document.querySelector("#preview img")?.src === image("blue"),
        dispose: () => {
            sinks.dispose();
            subscription.unsubscribe();
            dispose();
            const preview = document.querySelector("#preview");
            preview.querySelector("button")?.click();
            return (
                preview.firstChild.nodeType === Node.TEXT_NODE &&
                preview.firstChild.textContent === "Original " &&
                preview.lastChild === original &&
                preview.getAttribute("style") === originalStyle &&
                clicks === 1
            );
        }
    };
};
