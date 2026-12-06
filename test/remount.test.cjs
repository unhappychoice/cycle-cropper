const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setImmediate } = require("node:timers/promises");
const Stream = require("xstream").default;

const cropperModule = require.resolve("cropperjs");
require(cropperModule);
require.cache[cropperModule].exports = class {
    constructor(element, options) {
        this.element = element;
        this.options = options;
        this.replacements = [];
    }

    replace(url) {
        assert.equal(this.destroyed, undefined);
        this.replacements.push(url);
        this.element.src = url;
    }

    start() {}

    destroy() {
        assert.equal(this.destroyed, undefined);
        this.destroyed = true;
    }
};

const { CropperComponent } = require("../dist/component");

const setup = export$ => {
    const elements$ = Stream.create();
    const image$ = Stream.create();
    const props$ = Stream.create();
    const DOM = {
        select(selector) {
            assert.match(selector, /^#cropper-image-\d+$/);
            return { elements: () => elements$ };
        }
    };
    const sinks = CropperComponent({ DOM, image$, props$, export$ });
    const croppers = [];
    sinks.cropper$.addListener({ next: cropper => croppers.push(cropper) });

    return { elements$, image$, props$, sinks, croppers };
};

test("rebinds the cropper and its events when the image is remounted", () => {
    const { elements$, image$, props$, sinks, croppers } = setup();
    const events = [];
    sinks.crop$.addListener({ next: event => events.push(event) });

    const firstImage = {};
    const secondImage = {};
    props$.shamefullySendNext({ aspectRatio: 1 });
    elements$.shamefullySendNext([firstImage]);
    const firstCropper = croppers.at(-1);
    image$.shamefullySendNext("/first.png");

    elements$.shamefullySendNext([]);
    assert.equal(firstCropper.destroyed, true);
    assert.deepEqual(croppers, [firstCropper]);
    image$.shamefullySendNext("/hidden.png");

    elements$.shamefullySendNext([secondImage]);
    const secondCropper = croppers.at(-1);
    assert.notEqual(secondCropper, firstCropper);
    assert.deepEqual(croppers, [firstCropper, secondCropper]);
    assert.equal(secondImage.src, "/hidden.png");
    image$.shamefullySendNext("/hidden.png");
    assert.deepEqual(secondCropper.replacements, []);
    image$.shamefullySendNext("/second.png");
    assert.equal(firstImage.src, "/first.png");
    assert.equal(secondImage.src, "/second.png");

    const event = { type: "crop" };
    firstCropper.options.crop({ type: "crop" });
    secondCropper.options.crop(event);
    assert.deepEqual(events, [event]);
});

test("only recreates the cropper when the selected element changes", () => {
    const { elements$, props$, croppers } = setup();
    const firstImage = {};
    const secondImage = {};
    elements$.shamefullySendNext([firstImage]);
    props$.shamefullySendNext({ aspectRatio: 1 });
    const firstCropper = croppers.at(-1);
    assert.equal(firstCropper.options.aspectRatio, 1);

    elements$.shamefullySendNext([firstImage]);
    props$.shamefullySendNext({ aspectRatio: 2 });
    assert.deepEqual(croppers, [firstCropper]);
    assert.equal(firstCropper.destroyed, undefined);

    elements$.shamefullySendNext([secondImage]);
    assert.equal(firstCropper.destroyed, true);
    assert.equal(croppers.at(-1).element, secondImage);
    assert.equal(croppers.at(-1).options.aspectRatio, 2);
});

test("waits for a URL across element changes before applying the first saved crop", () => {
    const { elements$, image$, props$, croppers } = setup();
    const savedCrop = { x: 20, y: 30, width: 100, height: 80 };
    const firstImage = {};
    const secondImage = {};
    props$.shamefullySendNext({ data: savedCrop });
    elements$.shamefullySendNext([firstImage]);
    props$.shamefullySendNext({ aspectRatio: 2 });
    elements$.shamefullySendNext([]);
    elements$.shamefullySendNext([secondImage]);
    assert.deepEqual(croppers, []);

    image$.shamefullySendNext("/first.png");
    assert.equal(firstImage.src, undefined);
    assert.equal(secondImage.src, "/first.png");
    assert.deepEqual(croppers[0].options.data, savedCrop);

    elements$.shamefullySendNext([{}]);
    assert.equal(croppers[0].destroyed, true);
    assert.equal(croppers[1].options.aspectRatio, 2);
});

test("uses a null first props emission and resets options on a later mount", () => {
    const { elements$, props$, croppers } = setup();
    props$.shamefullySendNext(null);
    props$.shamefullySendNext({ aspectRatio: 2 });

    elements$.shamefullySendNext([{}]);
    assert.equal(croppers.at(-1).options.aspectRatio, undefined);
    elements$.shamefullySendNext([{}]);
    assert.equal(croppers.at(-1).options.aspectRatio, 2);

    props$.shamefullySendNext(undefined);
    elements$.shamefullySendNext([{}]);
    assert.equal(croppers.at(-1).options.aspectRatio, undefined);
});

test("exports from the current cropper after remounting", async () => {
    const export$ = Stream.never();
    const { elements$, props$, sinks, croppers } = setup(export$);
    const results = [];
    const blob = new Blob(["current"], { type: "image/png" });
    sinks.exportResult$.addListener({ next: result => results.push(result) });

    props$.shamefullySendNext({});
    elements$.shamefullySendNext([{}]);
    const firstCropper = croppers.at(-1);
    firstCropper.getCanvasData = () => assert.fail("The previous cropper was used");
    elements$.shamefullySendNext([]);
    export$.shamefullySendNext(null);

    elements$.shamefullySendNext([{}]);
    const currentCropper = croppers.at(-1);
    currentCropper.getCanvasData = () => ({ naturalWidth: 320, naturalHeight: 240 });
    currentCropper.getImageData = currentCropper.getCanvasData;
    currentCropper.getData = () => ({ width: 240, height: 240 });
    currentCropper.getCropBoxData = currentCropper.getData;
    currentCropper.getCroppedCanvas = () => ({
        toBlob(callback, type) {
            assert.equal(type, "image/png");
            callback(blob);
        }
    });
    export$.shamefullySendNext(null);

    await setImmediate();
    assert.deepEqual(results, [
        { ok: false, reason: "not-ready" },
        { ok: true, blob }
    ]);
});

test("drops queued replacements for the previous cropper when the image is remounted", async () => {
    const { elements$, image$, props$, croppers } = setup();
    let replacements = 0;
    props$.shamefullySendNext({
        error() {
            image$.shamefullySendNext("/fallback.png");
        }
    });
    elements$.shamefullySendNext([{}]);
    const firstCropper = croppers.at(-1);
    firstCropper.replace = () => replacements++;
    firstCropper.options.error({ type: "error" });

    const secondImage = {};
    elements$.shamefullySendNext([secondImage]);
    await setImmediate();

    assert.equal(firstCropper.destroyed, true);
    assert.equal(replacements, 0);
    assert.equal(secondImage.src, "/fallback.png");
});
