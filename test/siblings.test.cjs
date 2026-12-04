const assert = require("node:assert/strict");
const { test } = require("node:test");
const { JSDOM } = require("jsdom");
const Stream = require("xstream").default;

test("sibling croppers load their own URLs and emit their own crop events", async context => {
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

    const { div, makeDOMDriver } = require("@cycle/dom");
    const { run } = require("@cycle/run");
    const { CropperComponent } = require("..");
    const urls = ["/first.png", "/second.png"];
    const data = { x: 10, y: 15, width: 30, height: 40 };
    const props$ = Stream.of({ checkOrientation: false, autoCrop: false, data });
    const imageStreams = [Stream.create(), Stream.of(urls[1])];
    const events = urls.map(() => []);
    const croppers = [];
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
            return { DOM: Stream.combine(...siblings.map(sinks => sinks.DOM)).map(children => div(children)) };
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

        imageStreams[0].shamefullySendNext("/updated.png");
        assert.deepEqual(
            images.map(image => image.getAttribute("src")),
            ["/updated.png", urls[1]]
        );
    } finally {
        croppers.forEach(cropper => cropper.destroy());
        dispose();
    }
});
