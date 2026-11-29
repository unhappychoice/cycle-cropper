const assert = require("node:assert/strict");
const {test} = require("node:test");
const Stream = require("xstream").default;

require.cache[require.resolve("cropperjs/dist/cropper.css")] = { exports: {} };
require.cache[require.resolve("cropperjs")] = {
    exports: class Cropper {
        constructor(element) {
            this.replace = element.replace;
        }
    }
};

const {CropperComponent} = require("../dist");

test("disposing a cropper releases its shared image subscription", async () => {
    let emitImage;
    let starts = 0;
    let stops = 0;
    let notifyStopped;
    const stopped = new Promise(resolve => { notifyStopped = resolve; });
    const image$ = Stream.create({
        start(listener) {
            starts++;
            emitImage = image => listener.next(image);
        },
        stop() {
            stops++;
            notifyStopped();
        }
    });

    const replacedImages = [[], []];
    const [previous, active] = replacedImages.map(images => CropperComponent({
        DOM: { select: () => ({ element: () => Stream.of({ replace: image => images.push(image) }) }) },
        image$,
        props$: Stream.of({})
    }));

    assert.equal(starts, 1);
    emitImage("initial.png");
    previous.dispose();
    previous.dispose();
    emitImage("replacement.png");
    assert.deepEqual(replacedImages, [["initial.png"], ["initial.png", "replacement.png"]]);
    assert.equal(stops, 0);

    active.dispose();
    emitImage("after-disposal.png");
    await stopped;
    assert.equal(stops, 1);
    assert.deepEqual(replacedImages, [["initial.png"], ["initial.png", "replacement.png"]]);
});
