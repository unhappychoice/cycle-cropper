const assert = require("node:assert/strict");
const { test } = require("node:test");
const { default: Stream } = require("xstream");
const { view } = require("../dist/view");
const { mountImage, unmountImage } = require("./image-lifecycle.cjs");

for (const keyboard of [false, true]) {
    test(`only invokes source image hooks with keyboard=${keyboard}`, () => {
        const events = [];
        const controls = {
            insert: () => events.push("keyboard insert"),
            destroy: () => events.push("keyboard destroy")
        };
        const sinks = {
            DOM: view("#cropper-image-42", element => events.push(element), keyboard ? controls : undefined)
        };
        const image = {};
        mountImage(sinks, image);
        unmountImage(sinks);
        assert.deepEqual(events, [image, undefined]);
    });
}

test("reports a missing source image even when another image is present", () => {
    const sinks = { DOM: Stream.of({ children: [{ sel: "img.preview" }] }) };
    assert.throws(() => mountImage(sinks, {}), /Source image VNode not found/);
    assert.throws(() => unmountImage(sinks), /Source image VNode not found/);
});
