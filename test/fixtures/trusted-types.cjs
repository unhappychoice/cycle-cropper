const { button, div, makeDOMDriver } = require("@cycle/dom");
const { run } = require("@cycle/run");
const { CropperComponent } = require("../../dist");
const { default: Stream } = require("xstream");

const image = color =>
    `data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="${color}"/></svg>`
    )}`;

window.mountCropper = (
    preview,
    keyboard = false,
    container = "#app",
    { initialImage = image("red"), checkOrientation = preview ? true : undefined } = {}
) => {
    const image$ = Stream.never();
    const export$ = Stream.never();
    const original = document.querySelector("#preview button");
    const originalStyle = original.parentElement.getAttribute("style");
    let clicks = 0;
    original.addEventListener("click", () => clicks++);
    let readyCount = 0;
    let errorCount = 0;
    let result;
    let sinks;
    let instance;
    let renderCount = 0;
    const dispose = run(
        ({ DOM }) => {
            sinks = CropperComponent({
                DOM,
                image$: image$.startWith(initialImage),
                props$: Stream.of({
                    preview,
                    checkCrossOrigin: true,
                    ...(checkOrientation === undefined ? {} : { checkOrientation }),
                    aspectRatio: keyboard ? 1 : undefined,
                    autoCrop: !keyboard,
                    ready: () => readyCount++,
                    error: () => errorCount++
                }),
                keyboard,
                export$: keyboard ? DOM.select(".save").events("click") : export$
            });
            sinks.cropper$.addListener({ next: cropper => (instance = cropper) });
            return {
                DOM: sinks.DOM.map(cropper =>
                    div([cropper, ...(keyboard ? [button(".save", { attrs: { type: "button" } }, "Save")] : [])])
                )
            };
        },
        { DOM: makeDOMDriver(container) }
    );
    const subscription = sinks.exportResult$.subscribe({ next: value => (result = value) });

    window.cropperTest = {
        readyCount: () => readyCount,
        errorCount: () => errorCount,
        renderCount: () => renderCount,
        trackRenders: () => {
            const render = instance.render.bind(instance);
            instance.render = () => {
                renderCount++;
                render();
            };
        },
        setCrop: data => {
            instance.setData(data);
        },
        crop: () => instance.getData(true),
        imageData: () => instance.getImageData(),
        exportPNG: () => {
            result = undefined;
            export$.shamefullySendNext(null);
        },
        result: () => result,
        replace: () => image$.shamefullySendNext(image("blue")),
        replaceOnCrop: () => {
            sinks.crop$.take(1).addListener({
                next: () => {
                    instance.replace(image("blue"));
                    window.cropperTest.exportPNG();
                }
            });
            instance.move(1, 0);
        },
        restoreOriginal: () => image$.shamefullySendNext(image("red")),
        replaceImage: (url, direct) => (direct ? instance.replace(url) : image$.shamefullySendNext(url)),
        replaceSameSize: url => {
            instance.replace(url, true);
        },
        retry: url => image$.shamefullySendNext(url),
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
