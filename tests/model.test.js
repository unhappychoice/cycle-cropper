const assert = require("node:assert/strict");
const { test } = require("node:test");
const Stream = require("xstream").default;

const cropperPath = require.resolve("cropperjs");
require(cropperPath);
require.cache[cropperPath].exports = class {
    constructor(element, options) {
        this.element = element;
        this.options = options;
    }
};

const { model } = require("../dist/model");

test("initializes once when the first props arrive after the image mounts", () => {
    const { croppers, element$, props$ } = observeCroppers();
    const element = {};

    element$.shamefullySendNext(element);
    assert.equal(croppers.length, 0);

    props$.shamefullySendNext({ aspectRatio: 2 });
    assert.equal(croppers.length, 1);
    assert.equal(croppers[0].element, element);
    assert.equal(croppers[0].options.aspectRatio, 2);

    props$.shamefullySendNext({ aspectRatio: 3 });
    element$.shamefullySendNext({});
    assert.equal(croppers.length, 1);
});

test("initializes with the first props when they arrive before the image", () => {
    const { croppers, element$, props$ } = observeCroppers();
    const element = {};

    props$.shamefullySendNext({ aspectRatio: 2 });
    props$.shamefullySendNext({ aspectRatio: 3 });
    assert.equal(croppers.length, 0);

    element$.shamefullySendNext(element);
    assert.equal(croppers.length, 1);
    assert.equal(croppers[0].element, element);
    assert.equal(croppers[0].options.aspectRatio, 2);
});

function observeCroppers() {
    const element$ = Stream.create();
    const props$ = Stream.create();
    const croppers = [];

    model({
        onImageChanged$: Stream.never(),
        onImageElementLoaded$: element$,
        onPropsLoaded$: props$
    }).map(state => state.cropper).filter(Boolean).addListener({
        next: cropper => croppers.push(cropper)
    });

    return { croppers, element$, props$ };
}
