const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setImmediate } = require("node:timers/promises");
const { JSDOM } = require("jsdom");
const { default: Stream } = require("xstream");

test("keyboard crops are scoped to the focused, ready instance and use Cropper.js limits", async t => {
    const { window } = new JSDOM('<div id="app"></div>', { url: "https://example.test/", pretendToBeVisual: true });
    const { document } = window;
    Object.assign(global, {
        window,
        document,
        MutationObserver: window.MutationObserver,
        CustomEvent: window.CustomEvent
    });
    t.after(() => window.close());
    if (document.readyState !== "complete") await new Promise(resolve => window.addEventListener("load", resolve));

    const { div, makeDOMDriver } = require("@cycle/dom");
    const { run } = require("@cycle/run");
    const { CropperComponent } = require("..");
    const image$ = Stream.never();
    const ratio$ = Stream.never();
    const previewError = t.mock.fn();
    const croppers = [];
    const crops = [];
    let onCrop;
    const dispose = run(
        ({ DOM }) => {
            const components = [
                { keyboard: true, aspectRatio: 2, minCropBoxWidth: 60 },
                { keyboard: true, cropBoxMovable: false, cropBoxResizable: false },
                { preview: ".cropper-keyboard-control", error: previewError }
            ].map(({ keyboard, ...props }, index) => {
                const sinks = CropperComponent({
                    DOM,
                    keyboard,
                    image$: index === 0 ? image$.startWith("/first.png") : Stream.of("/other.png"),
                    aspectRatio$: index === 0 ? ratio$ : undefined,
                    props$: Stream.of({ autoCrop: false, viewMode: 1, ...props })
                });
                sinks.cropper$.addListener({ next: cropper => (croppers[index] = cropper) });
                if (index === 0)
                    sinks.crop$.addListener({
                        next: event => {
                            crops.push(event);
                            onCrop?.();
                        }
                    });
                t.after(sinks.dispose);
                return sinks.DOM;
            });
            return { DOM: Stream.combine(...components).map(children => div(children)) };
        },
        { DOM: makeDOMDriver("#app") }
    );
    t.after(dispose);
    await setImmediate();

    const controls = document.querySelectorAll(".cropper-keyboard-control");
    assert.equal(controls.length, 2);
    const [first, second] = controls;
    const [cropper, locked, sibling] = croppers;
    const key = (control, key, modifiers) =>
        !control.dispatchEvent(
            new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers })
        );
    const create = () => key(first, "Enter");
    await t.test("rejects sibling previews targeting keyboard controls and preserves their descriptions", () => {
        decode(sibling);
        assert.equal(previewError.mock.callCount(), 1);
        assert.match(previewError.mock.calls[0].arguments[0].detail.message, /preview target/i);
        controls.forEach(control => {
            assert.match(document.getElementById(control.getAttribute("aria-describedby")).textContent, /Enter.*Shift/);
        });
    });
    [first, second].forEach(control => {
        assert.equal(control.tabIndex, 0);
        assert.equal(control.getAttribute("aria-label"), "Crop selection");
    });
    assert.notEqual(first.getAttribute("aria-describedby"), second.getAttribute("aria-describedby"));
    first.focus();
    assert.equal(create(), false);
    decode(cropper);
    decode(locked);
    assert.equal(key(second, "Enter"), false);
    assert.deepEqual(locked.getCropBoxData(), {});
    assert.equal(key(first, "ArrowRight"), false);
    assert.equal(key(first, "Enter", { shiftKey: true }), false);
    assert.equal(create(), true);
    assert.equal(key(first, "Tab"), false);
    assert.equal(key(first, "ArrowRight", { ctrlKey: true }), false);

    const preview = t.mock.method(cropper, "preview");
    const assertStep = (arrow, modifiers, changed) => {
        const box = cropper.getCropBoxData();
        const cropCount = crops.length;
        const previewCount = preview.mock.callCount();
        assert.equal(key(first, arrow, modifiers), true);
        assert.equal(crops.length - cropCount, Number(changed));
        assert.equal(preview.mock.callCount() - previewCount, Number(changed));
        if (changed) assert.notDeepEqual(cropper.getCropBoxData(), box);
        else assert.deepEqual(cropper.getCropBoxData(), box);
    };
    const shift = { shiftKey: true };
    const repeat = { repeat: true };
    const shiftRepeat = { ...shift, ...repeat };
    const initial = cropper.getCropBoxData();
    assertStep("ArrowRight", undefined, true);
    assert.equal(cropper.getCropBoxData().left, initial.left + 10);
    for (const arrow of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
        for (let step = 0; step < 40; step++) key(first, arrow);
        assertStep(arrow, repeat, false);
    }
    assertStep("ArrowUp", shift, true);
    for (let step = 0; step < 20; step++) key(first, "ArrowUp", { shiftKey: true });
    const shrunk = cropper.getCropBoxData();
    assert.equal(shrunk.width, 60);
    assert.equal(shrunk.height, 30);
    assertStep("ArrowUp", shiftRepeat, false);
    assertStep("ArrowLeft", shiftRepeat, false);
    assertStep("ArrowRight", shift, true);
    for (let step = 0; step < 40; step++) key(first, "ArrowRight", { shiftKey: true });
    const expanded = cropper.getCropBoxData();
    assert.equal(expanded.width / expanded.height, 2);
    const canvas = cropper.getCanvasData();
    assert.ok(expanded.left + expanded.width <= canvas.left + canvas.width);
    assert.ok(expanded.top + expanded.height <= canvas.top + canvas.height);
    assertStep("ArrowRight", shiftRepeat, false);
    assertStep("ArrowDown", shiftRepeat, false);

    ratio$.shamefullySendNext(NaN);
    const free = cropper.getCropBoxData();
    assertStep("ArrowLeft", shift, true);
    assert.equal(cropper.getCropBoxData().width, free.width - 10);
    assert.equal(cropper.getCropBoxData().height, free.height);

    cropper.disable();
    assert.equal(key(first, "ArrowLeft"), false);
    cropper.enable();
    image$.shamefullySendNext("/replacement.png");
    await Promise.resolve();
    assert.equal(create(), false);
    decode(cropper);
    assert.equal(document.activeElement, first);
    assert.deepEqual(cropper.getCropBoxData(), {});
    assert.equal(create(), true);

    const replaceOnCrop = t.mock.fn(() => {
        onCrop = undefined;
        assert.equal(cropper.replace("/keyboard-replacement.png"), cropper);
        assert.equal(cropper.element.getAttribute("src"), "/replacement.png");
    });
    onCrop = replaceOnCrop;
    assert.equal(key(first, "ArrowRight"), true);
    assert.equal(replaceOnCrop.mock.callCount(), 1);
    assert.equal(cropper.element.getAttribute("src"), "/replacement.png");
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(cropper.element.getAttribute("src"), "/keyboard-replacement.png");
    assert.equal(create(), false);

    second.focus();
    assert.equal(key(second, "Enter"), true);
    const box = locked.getCropBoxData();
    assert.equal(key(second, "ArrowLeft"), false);
    assert.equal(key(second, "ArrowDown", { shiftKey: true }), false);
    assert.deepEqual(locked.getCropBoxData(), box);

    locked.destroy();
    assert.equal(document.activeElement, second);
    assert.equal(key(second, "Enter"), false);
});

function decode({ image, element }) {
    const { defaultView: window, body } = element.ownerDocument;
    image.dispatchEvent(new window.Event("load"));
    const sizingImage = body.lastElementChild;
    sizingImage.width = 320;
    sizingImage.height = 240;
    sizingImage.dispatchEvent(new window.Event("load"));
}
