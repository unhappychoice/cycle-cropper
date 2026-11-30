const assert = require("node:assert/strict");
const {test} = require("node:test");
const Stream = require("xstream").default;

const cropperModule = require.resolve("cropperjs");
require(cropperModule);
require.cache[cropperModule].exports = class {
    constructor(element, options) {
        this.element = element;
        this.options = options;
    }

    replace(url) {
        assert.equal(this.destroyed, undefined);
        this.element.src = url;
    }

    destroy() {
        assert.equal(this.destroyed, undefined);
        this.destroyed = true;
    }
};

const {CropperComponent} = require("../dist/component");

const setup = () => {
    const elements$ = Stream.create();
    const image$ = Stream.create();
    const props$ = Stream.create();
    const DOM = {
        select(selector) {
            assert.equal(selector, "#cropper-image");
            return { elements: () => elements$ };
        }
    };
    const sinks = CropperComponent({ DOM, image$, props$ });
    const croppers = [];
    sinks.cropper$.addListener({ next: cropper => croppers.push(cropper) });

    return { elements$, image$, props$, sinks, croppers };
};

test("rebinds the cropper and its events when the image is remounted", () => {
    const {elements$, image$, props$, sinks, croppers} = setup();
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
    assert.equal(croppers.at(-1), undefined);
    image$.shamefullySendNext("/hidden.png");

    elements$.shamefullySendNext([secondImage]);
    const secondCropper = croppers.at(-1);
    assert.notEqual(secondCropper, firstCropper);
    assert.equal(secondImage.src, "/hidden.png");
    image$.shamefullySendNext("/second.png");
    assert.equal(firstImage.src, "/first.png");
    assert.equal(secondImage.src, "/second.png");

    const event = { type: "crop" };
    firstCropper.options.crop({ type: "crop" });
    secondCropper.options.crop(event);
    assert.deepEqual(events, [event]);
});

test("only recreates the cropper when the selected element changes", () => {
    const {elements$, props$, croppers} = setup();
    const firstImage = {};
    const secondImage = {};
    elements$.shamefullySendNext([firstImage]);
    props$.shamefullySendNext({ aspectRatio: 1 });
    const firstCropper = croppers.at(-1);
    assert.equal(firstCropper.options.aspectRatio, 1);

    elements$.shamefullySendNext([firstImage]);
    props$.shamefullySendNext({ aspectRatio: 2 });
    assert.deepEqual(croppers, [undefined, firstCropper]);
    assert.equal(firstCropper.destroyed, undefined);

    elements$.shamefullySendNext([secondImage]);
    assert.equal(firstCropper.destroyed, true);
    assert.equal(croppers.at(-1).element, secondImage);
    assert.equal(croppers.at(-1).options.aspectRatio, 2);
});
