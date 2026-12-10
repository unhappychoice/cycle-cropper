const assert = require("node:assert/strict");
const { test } = require("node:test");
const { JSDOM } = require("jsdom");
const Stream = require("xstream").default;

test("sibling croppers bind independently without image lookups during DOM updates", async context => {
    const { window } = new JSDOM('<div id="app"></div>', { url: "https://example.test/", pretendToBeVisual: true });
    await new Promise(resolve => window.addEventListener("load", resolve));

    const browserGlobals = {
        window,
        document: window.document,
        MutationObserver: window.MutationObserver,
        CustomEvent: window.CustomEvent
    };
    const previousGlobals = Object.getOwnPropertyDescriptors(global);
    Object.assign(global, browserGlobals);
    require.extensions[".css"] = () => {};
    context.after(() => {
        Object.keys(browserGlobals).forEach(name => {
            delete global[name];
            if (previousGlobals[name]) {
                Object.defineProperty(global, name, previousGlobals[name]);
            }
        });
        delete require.extensions[".css"];
        window.close();
    });

    const { div, p, makeDOMDriver } = require("@cycle/dom");
    const { run } = require("@cycle/run");
    const { CropperComponent } = require("..");
    const urls = ["/first.png", "/second.png"];
    const data = { x: 10, y: 15, width: 30, height: 40 };
    const props$ = Stream.of({
        checkOrientation: false,
        autoCrop: false,
        minContainerWidth: 320,
        minContainerHeight: 240,
        data
    });
    const imageStreams = [Stream.create(), Stream.of(urls[1])];
    const events = urls.map(() => []);
    const croppers = [];
    const showFirst$ = Stream.never().startWith(true);
    const message$ = Stream.never().startWith("Initial message");
    const root = document.getElementById("app");
    const querySelectorAll = context.mock.method(window.Element.prototype, "querySelectorAll");
    const dispose = run(
        ({ DOM }) => {
            const siblings = imageStreams.map((image$, index) => {
                const sinks = CropperComponent({ DOM, image$, props$ });
                sinks.cropper$.filter(Boolean).addListener({
                    next: cropper => {
                        croppers[index] = cropper;
                    }
                });
                sinks.crop$.addListener({ next: event => events[index].push(event) });
                if (index === 0) image$.shamefullySendNext(urls[0]);
                return sinks;
            });
            return {
                DOM: Stream.combine(showFirst$, message$, siblings[0].DOM, siblings[1].DOM).map(
                    ([showFirst, message, first, second]) =>
                        div([p(message), ...(showFirst ? [first, second] : [second])])
                )
            };
        },
        { DOM: makeDOMDriver("#app") }
    );

    try {
        await new Promise(resolve => setImmediate(resolve));
        const images = Array.from(document.querySelectorAll("#app img[id]"));
        assert.equal(images.length, 2);
        assert.deepEqual(
            croppers.map(cropper => cropper.element),
            images
        );
        assert.deepEqual(
            images.map(image => image.getAttribute("src")),
            urls
        );

        // jsdom does not decode images. Supply the load events and size Cropper.js waits for.
        const setData = croppers.map(cropper => context.mock.method(cropper, "setData"));
        croppers.forEach(cropper => {
            cropper.image.dispatchEvent(new window.Event("load"));
            cropper.sizingImage.width = 100;
            cropper.sizingImage.height = 100;
            cropper.sizingImage.dispatchEvent(new window.Event("load"));
        });
        croppers.forEach(cropper => assert.equal(cropper.ready, true));
        setData.forEach(method =>
            assert.deepEqual(
                method.mock.calls.map(call => call.arguments),
                [[data]]
            )
        );

        croppers[0].crop();
        assert.deepEqual(
            events.map(received => received.length),
            [1, 0]
        );
        croppers[1].crop();
        assert.deepEqual(
            events.map(received => received.length),
            [1, 1]
        );
        assert.deepEqual(
            events.map(([event]) => event.target),
            images
        );

        await flushDOM();
        querySelectorAll.mock.resetCalls();
        for (const cropper of croppers) {
            await dragCropBox(window, cropper);
        }
        message$.shamefullySendNext("Updated message");
        await flushDOM();
        assert.equal(root.querySelector("p").textContent, "Updated message");
        assert.deepEqual(
            querySelectorAll.mock.calls
                .map(call => call.arguments[0])
                .filter(selector => /^#cropper-image-\d+$/.test(selector)),
            []
        );

        const [firstCropper, secondCropper] = croppers;
        const destroy = context.mock.method(firstCropper, "destroy");
        showFirst$.shamefullySendNext(false);
        await flushDOM();
        assert.equal(destroy.mock.callCount(), 1);
        assert.equal(images[0].isConnected, false);
        assert.deepEqual(Array.from(root.querySelectorAll("img[id]")), [images[1]]);

        showFirst$.shamefullySendNext(true);
        await flushDOM();
        assert.notEqual(croppers[0], firstCropper);
        assert.notEqual(croppers[0].element, images[0]);
        assert.equal(croppers[0].element, root.querySelector("img[id]"));
        assert.equal(croppers[0].element.getAttribute("src"), urls[0]);
        assert.equal(croppers[1], secondCropper);

        imageStreams[0].shamefullySendNext("/updated.png");
        await Promise.resolve();
        assert.deepEqual(
            croppers.map(cropper => cropper.element.getAttribute("src")),
            ["/updated.png", urls[1]]
        );
    } finally {
        dispose();
    }
});

const flushDOM = () => new Promise(resolve => setImmediate(resolve));

async function dragCropBox(window, cropper) {
    const [down, move, up] =
        "PointerEvent" in window ? ["pointerdown", "pointermove", "pointerup"] : ["mousedown", "mousemove", "mouseup"];
    const dispatch = (target, type, clientX, buttons) =>
        target.dispatchEvent(new window.MouseEvent(type, { bubbles: true, clientX, buttons }));
    const previous = cropper.cropBox.style.transform;
    dispatch(cropper.face, down, 20, 1);
    dispatch(window.document, move, 40, 1);
    assert.notEqual(cropper.cropBox.style.transform, previous);
    await flushDOM();
    dispatch(window.document, up, 40, 0);
    await flushDOM();
}
